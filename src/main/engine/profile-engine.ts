/**
 * ProfileEngine - Core engine that orchestrates file processing.
 *
 * Responsibilities:
 * - Manages file watchers for local folders
 * - Manages FTP/SFTP pollers for remote sources
 * - Queues and processes files through the audio pipeline
 * - Injects metadata into processed files
 *
 * This engine runs independently of the UI window and continues
 * processing when the window is hidden.
 *
 * Performance notes:
 *   - Filename regex is compiled and run ONCE per file in processJob() and the resulting
 *     match + token map are threaded into buildOutputPaths, injectMetadata, handleHoldRelease,
 *     and addToCalendarForConfirmation — eliminating 3 redundant parses per file.
 *   - The FTP poller batches release_queue and download_history lookups before its per-file
 *     loop, passing scheduledDedupePassed=true for files it already validated so the engine
 *     skips the redundant second release_queue check.
 */
import fs from "fs";
import path from "path";
import { app } from "electron";
import { getConnection } from "../database/connection";
import { getProfileById } from "../database/repositories/profileRepo";
import type { IShowProfile, DayScheduleEntry, ActivityEvent, TagMixReport } from "../../shared/types";
import { getDayEntry, calculateQueueReleaseDate } from "../../shared/scheduleUtils";
import { formatCountdown, formatHeldNote } from "../../shared/formatCountdown";
import { formatTransferDetail } from "../../shared/transferProgress";
import { MetadataService } from "./metadata";
import { applyPromoMetadataOverlay } from "./promoMetadata";
import { ProcessingPipeline } from "./processing";
import { WatcherManager } from "./watcher";
import { JobQueue, type QueuedJob } from "./jobQueue";
import { FtpPoller, type DownloadedFile } from "./ftp-poller";
import {
  parseFilenameTokens,
  extractAirdate,
  applyTemplate,
  buildTokenMap,
} from "./fileTokenUtils";
import { findPromoFilesForAirdate } from "./promoRestart";
import {
  deletePromoHistoryByFilename,
  getPromoHistoryFilenames,
  loadHistoryBatch,
  recordDownload,
} from "../database/repositories/historyRepo";
import { getReviewHistory, recordTagReview } from "../database/repositories/tagReviewRepo";
import { reviewTagMix, failedCheckDetails, failedMixReport } from "../services/promoMixReview";
import { getEmailService } from "../services/emailService";

/**
 * Pointer to the automated review of a promo's tag mix.
 * id is null when the review could not be stored; flagged still applies.
 */
interface TagReviewRef {
  id: number | null;
  flagged: boolean;
}

interface EngineStatus {
  running: boolean;
  paused: boolean;
  activeWatchers: number;
  activePollers: number;
  pollingCount: number;
  queueLength: number;
  processingCount: number;
}

export class ProfileEngine {
  private watcherManager = new WatcherManager();
  private ftpPoller = new FtpPoller();
  private processing = new ProcessingPipeline();
  private metadataService = new MetadataService();
  private jobQueue = new JobQueue({ concurrency: 1 });
  private profiles = new Map<number, IShowProfile>();
  private running = false;

  /**
   * Ring buffer of recent engine events. Cap = 50 because that's the most an
   * operator will scroll through in the activity ticker before they should be
   * looking at the full Activity page; an indefinite buffer would only grow.
   * Newest-first order; oldest evicted when the cap is exceeded.
   */
  private activityRing: ActivityEvent[] = [];
  private static readonly ACTIVITY_RING_CAP = 50;

  constructor() {
    // Set up the job processor
    this.jobQueue.setProcessor(this.processJob.bind(this));
  }

  /**
   * Starts the engine with the given profiles.
   */
  start(profiles: IShowProfile[]): void {
    console.log("[Engine] Starting with", profiles.length, "profiles");
    this.stop();
    this.running = true;

    for (const profile of profiles) {
      this.addProfile(profile);
    }

    this.jobQueue.start();
  }

  /**
   * Adds a profile to the engine.
   */
  addProfile(profile: IShowProfile): void {
    this.profiles.set(profile.id, profile);

    if (!profile.active) {
      console.log(`[Engine] Profile "${profile.name}" is inactive, skipping`);
      return;
    }

    // Validate the profile
    const validation = this.processing.validateProfile(profile);
    if (!validation.valid) {
      console.warn(`[Engine] Profile "${profile.name}" has validation errors:`, validation.errors);
    }

    // Start watching for local folders
    if (profile.source.type === "folder") {
      // Load skip-set from download_history to prevent re-processing on restart
      const { byFilenameAndMtime } = loadHistoryBatch(profile.id, "main");
      console.log(
        `[Engine] Loaded ${byFilenameAndMtime.size} history entries for skip-set (profile "${profile.name}")`
      );

      // Load a separate skip-set for promo files (source="promo") so promo dedup
      // is independent of main show dedup.
      const promoHistory = profile.promo?.enabled && profile.promo?.localPath
        ? loadHistoryBatch(profile.id, "promo").byFilenameAndMtime
        : undefined;

      // WHY ReleaseScheduler.getHoldingDirectory() here (not in watcher): the watcher
      // should not depend on the release pipeline. The engine knows the staging dir
      // and passes it in, keeping the watcher a pure filesystem concern.
      // WHY require() instead of top-level import: ReleaseScheduler has a circular
      // dependency with profile-engine, so it's dynamically imported elsewhere in this
      // file. require() is synchronous, keeping addProfile() sync.
      let stagingDir: string | undefined;
      if (profile.source.fileHandling) {
        try {
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy CJS require avoids a circular import with release-scheduler
          const { ReleaseScheduler } = require("./release-scheduler");
          stagingDir = ReleaseScheduler.getHoldingDirectory();
        } catch (err) {
          console.warn("[Engine] Could not get holding directory for staging:", err);
        }
      }

      this.watcherManager.startWatching(
        profile,
        (filePath, detectedProfile) => {
          this.handleFileDetected(filePath, detectedProfile);
        },
        { processExisting: profile.source.processExisting ?? true },
        byFilenameAndMtime,
        stagingDir,
        // Promo handler: enqueue using the promo-overridden profile so downstream
        // processing applies promo.exportOverride / releaseFilename / tagMix.
        (promoPath, detectedProfile) => {
          this.handleLocalPromoDetected(promoPath, detectedProfile);
        },
        promoHistory
      );
    }

    // Schedule FTP/SFTP polling
    if (profile.source.type === "ftp" || profile.source.type === "sftp") {
      this.ftpPoller.scheduleProfile(profile, async (pollProfile, files) => {
        await this.handleFtpFiles(pollProfile, files);
      });
    }
  }

  /**
   * Checks whether the release queue already contains a non-error entry for a given
   * profile/day combination.
   *
   * WHY: This is the strongest signal that we already processed (or scheduled) the program
   * and should avoid stacking duplicates.
   */
  private hasNonErrorReleaseQueueItemForAirdate(profileId: number, airdate: string): boolean {
    try {
      const db = getConnection();
      // WHY is_promo = 0: this dedupe runs from handleFileDetected for the
      // MAIN-show pipeline only. Promos for the same airdate live in the same
      // table, and without this filter a promo's queue row would block its main
      // show from processing ("Skipping duplicate scheduled file" even though
      // only the promo has been queued). Promos and mains are independently
      // tracked — each pipeline only dedupes against its own kind.
      const row = db
        .prepare(
          `SELECT 1 FROM release_queue
           WHERE profile_id = ?
           AND parsed_airdate = ?
           AND is_promo = 0
           AND status NOT IN ('error', 'cancelled')
           LIMIT 1`
        )
        .get(profileId, airdate);

      return row !== undefined;
    } catch (error) {
      // WHY: Dedupe should never prevent processing due to a DB hiccup.
      console.warn("[Engine] Failed to query release_queue for dedupe:", error);
      return false;
    }
  }

  /**
   * Determines whether a newly detected file should be skipped because we already have
   * the scheduled program for that day.
   *
   * WHY: Scheduled shows often produce exactly one program per day per profile.
   * When the remote side re-uploads or touches files, we can otherwise enqueue duplicates
   * and stack up items in the calendar/release queue.
   *
   * NOTE: We intentionally do NOT apply this when the user has enabled
   * `forceRedownload` / `watchForChanges`, since those profiles explicitly want
   * repeated processing of the same logical program.
   */
  private shouldSkipDueToExistingScheduledProgram(profile: IShowProfile, filePath: string): boolean {
    const scheduleEnabled = Boolean(profile.schedule?.enabled);
    if (!scheduleEnabled) return false;

    const isRemoteSource = profile.source.type === "ftp" || profile.source.type === "sftp";
    const smartStrategyEnabled = isRemoteSource ? Boolean(profile.source.useDownloadStrategy) : true;

    // WHY: When Smart Strategy is disabled (News Mode), the operator expects the latest
    // download to overwrite the prior content and be processed again. We should not skip
    // due to existing scheduled entries.
    const wantsRewrite = Boolean(
      profile.source.forceRedownload ||
      profile.source.watchForChanges ||
      (isRemoteSource && !smartStrategyEnabled)
    );
    if (wantsRewrite) return false;

    const filename = path.basename(filePath);
    // WHY shared utility: previously duplicated parseFilenameTokens + extractAirdate inline.
    // Using the shared versions ensures consistent padding across the engine.
    const match = parseFilenameTokens(filename, profile.source.filePattern);
    const airdate = extractAirdate(match);

    // If we cannot parse a date, we cannot safely dedupe.
    if (!airdate) return false;

    if (!this.hasNonErrorReleaseQueueItemForAirdate(profile.id, airdate)) return false;

    console.log(
      `[Engine] Skipping duplicate scheduled file for "${profile.name}" (airdate ${airdate} already queued)`
    );
    return true;
  }

  /**
   * Updates a profile in the engine.
   */
  updateProfile(profile: IShowProfile): void {
    this.removeProfile(profile.id);
    this.addProfile(profile);
  }

  /**
   * Removes a profile from the engine.
   */
  removeProfile(profileId: number): void {
    this.watcherManager.stopWatching(profileId);
    this.ftpPoller.cancelProfile(profileId);
    this.profiles.delete(profileId);
  }

  /**
   * Reloads a specific profile's watchers/pollers.
   */
  reloadProfile(profileId: number): void {
    // Try to get from engine's Map first
    let profile = this.profiles.get(profileId);

    // If not in Map, try to fetch from database (e.g., newly created profile)
    if (!profile) {
      const dbProfile = getProfileById(profileId);
      if (dbProfile) {
        this.addProfile(dbProfile);
        return; // addProfile already sets up watchers/pollers
      }
      console.warn(`[Engine] reloadProfile: Profile ${profileId} not found`);
      return;
    }

    this.updateProfile(profile);
  }

  /**
   * Stops the engine.
   */
  stop(): void {
    console.log("[Engine] Stopping");
    this.watcherManager.stopAll();
    this.ftpPoller.cancelAll();
    this.profiles.clear();
    this.running = false;
  }

  /**
   * Pauses processing (watchers continue, but queue is paused).
   */
  pause(): void {
    console.log("[Engine] Pausing");
    this.jobQueue.pause();
  }

  /**
   * Resumes processing.
   */
  resume(): void {
    console.log("[Engine] Resuming");
    this.jobQueue.resume();
  }

  /**
   * Returns the current engine status.
   */
  getStatus(): EngineStatus {
    return {
      running: this.running,
      paused: this.jobQueue.isPaused(),
      activeWatchers: this.watcherManager.getActiveCount(),
      activePollers: this.ftpPoller.getActiveCount(),
      // WHY: FTP download/polling happens before processing jobs enter the queue.
      // Exposing this allows the UI to show "Downloading" vs "Processing".
      pollingCount: this.ftpPoller.getPollingCount(),
      queueLength: this.jobQueue.getQueueLength(),
      processingCount: this.jobQueue.getProcessingCount(),
    };
  }

  /**
   * Append an event to the activity ring buffer.
   *
   * This is a parallel sink — it does NOT replace existing console.log/error
   * calls. It exists purely to back the Mission Control activity ticker in the UI.
   */
  pushActivity(event: ActivityEvent): void {
    // Prepend so newest is always at index 0 (newest-first order).
    this.activityRing.unshift(event);
    // Evict oldest entries by truncating the array when cap is exceeded.
    if (this.activityRing.length > ProfileEngine.ACTIVITY_RING_CAP) {
      this.activityRing.length = ProfileEngine.ACTIVITY_RING_CAP;
    }
  }

  /**
   * Returns a copy of the recent activity ring buffer in newest-first order.
   *
   * WHY slice: callers get a snapshot; mutations to the returned array cannot
   * corrupt the internal ring.
   */
  getRecentActivity(): ActivityEvent[] {
    return this.activityRing.slice();
  }

  /**
   * Snapshot per-profile activity for MissionControl's activity grid.
   *
   * Composes existing internal state — watcher/poller maps, in-flight jobs,
   * release_queue lookups — into a single per-profile array. Sort order is
   * applied client-side (renderer) so this method can stay O(P).
   */
  getProfileActivityStatus(): import("../../shared/types").ProfileActivityStatus[] {
    const isPaused = this.jobQueue.isPaused();
    const out: import("../../shared/types").ProfileActivityStatus[] = [];
    const now = Date.now();

    for (const [profileId, profile] of this.profiles.entries()) {
      if (!profile.active) continue;

      // 1. Engine-paused short-circuit
      if (isPaused) {
        out.push({
          profileId,
          profileName: profile.name,
          state: "paused",
          detail: "engine paused",
          lastEventAt: new Date(now).toISOString(),
        });
        continue;
      }

      // Lookup the most-recent release_queue row for this profile within the
      // last 7 days, then derive state from it. WHY 7 days: an `error` row from
      // 3 weeks ago should not permanently mark the profile as failed if more
      // recent runs succeeded. WHY ORDER BY release_time DESC: a recent
      // `released` row supersedes an older `error` row, which is the spec's
      // "no later non-error row supersedes it" rule.
      const db = getConnection();
      const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
      const queueRow = db.prepare(`
        SELECT id, status, release_time, file_path, error_message
        FROM release_queue
        WHERE profile_id = ?
          AND status IN ('error','released','confirmed')
          AND release_time >= ?
        ORDER BY release_time DESC
        LIMIT 1
      `).get(profileId, sevenDaysAgo) as
        | { id: number; status: string; release_time: string | null; file_path: string; error_message: string | null }
        | undefined;

      if (queueRow) {
        if (queueRow.status === "error") {
          out.push({
            profileId,
            profileName: profile.name,
            state: "error",
            detail: queueRow.error_message?.slice(0, 80) || "pipeline error",
            lastEventAt: new Date(now).toISOString(),
          });
          continue;
        }
        if ((queueRow.status === "released" || queueRow.status === "confirmed") && queueRow.release_time) {
          const releaseMs = new Date(queueRow.release_time).getTime();
          if (now - releaseMs <= 60 * 60 * 1000) {
            const minsAgo = Math.max(0, Math.round((now - releaseMs) / 60000));
            out.push({
              profileId,
              profileName: profile.name,
              state: "released",
              detail: minsAgo === 0 ? "just released" : `released ${minsAgo}m ago`,
              lastEventAt: new Date(now).toISOString(),
            });
            continue;
          }
        }
        // Otherwise: the row is a release more than 60 minutes old. Fall
        // through to the engine-runtime branches below.
      }

      // Files this show is holding for a later release. WHY 'pending': that is
      // the status the release queue stores for a held file. This method used
      // to look for 'scheduled', which is never stored, so held files were
      // never mentioned here. It is appended to the idle lines below as a note
      // rather than shown as a state — see formatHeldNote for why.
      let heldNote = "";
      try {
        const held = db.prepare(`
          SELECT COUNT(*) AS n, MIN(release_time) AS next
          FROM release_queue
          WHERE profile_id = ? AND status = 'pending'
        `).get(profileId) as { n: number; next: string | null } | undefined;
        if (held && held.n > 0) {
          const nextMs = held.next ? new Date(held.next).getTime() : null;
          heldNote = formatHeldNote(held.n, nextMs, now);
        }
      } catch (err) {
        // The note is a nicety; a failed lookup must not blank the whole pane.
        console.warn(`[Engine] Held-file lookup failed for profile ${profileId}:`, err);
      }
      /** Adds the held note to an idle status line, when there is one. */
      const withHeld = (detail: string): string => (heldNote ? `${detail} · ${heldNote}` : detail);

      // 2. Polling states (FTP/SFTP only)
      const sourceType = profile.source?.type;
      if (sourceType === "ftp" || sourceType === "sftp") {
        // A transfer in flight outranks "polling": it is the more specific and
        // more useful thing to report, and it is the state an operator stares
        // at wondering whether anything is still moving.
        const transfer = this.ftpPoller.getTransfer?.(profileId);
        if (transfer) {
          out.push({
            profileId,
            profileName: profile.name,
            state: "downloading",
            detail: `${transfer.filename} · ${formatTransferDetail(
              transfer.bytes,
              transfer.total,
              Date.now() - transfer.startedAt,
              { queued: transfer.queued }
            )}`,
            progress:
              transfer.total && transfer.total > 0
                ? Math.min(1, transfer.bytes / transfer.total)
                : undefined,
            lastEventAt: new Date(now).toISOString(),
          });
          continue;
        }
        if (this.ftpPoller.isPollingNow(profileId)) {
          out.push({
            profileId,
            profileName: profile.name,
            state: "polling-now",
            detail: `checking ${sourceType.toUpperCase()} now…`,
            lastEventAt: new Date(now).toISOString(),
          });
          continue;
        }
        const nextPollMs = this.ftpPoller.getNextPollAt?.(profileId);
        if (nextPollMs) {
          // WHY formatCountdown rather than mm:ss: a daily cron rendered as
          // "next check in 1440:00", which is correct and unreadable.
          const secs = Math.max(0, Math.round((nextPollMs - now) / 1000));
          out.push({
            profileId,
            profileName: profile.name,
            state: "polling-idle",
            detail: withHeld(`next check in ${formatCountdown(secs)}`),
            lastEventAt: new Date(now).toISOString(),
            nextPollAt: new Date(nextPollMs).toISOString(),
          });
          continue;
        }
      }

      // 3. Folder watcher attached → 'watching' (idle baseline for folder sources)
      if (this.watcherManager.isWatching(profileId)) {
        out.push({
          profileId,
          profileName: profile.name,
          state: "watching",
          detail: withHeld("watching folder"),
          lastEventAt: new Date(now).toISOString(),
        });
        continue;
      }

      // 4. Default: idle
      out.push({
        profileId,
        profileName: profile.name,
        state: "idle",
        detail: heldNote || "no recent activity",
        lastEventAt: new Date(now).toISOString(),
      });
    }

    return out;
  }

  /**
   * Manually triggers a folder scan for a profile.
   *
   * Always fetches a fresh profile from the database so the scan uses the
   * CURRENT config (filePattern, dateFilter, etc.), not whatever was loaded
   * when the watcher was started. This matters when the user edits settings
   * in the UI and then clicks "Run Now" without restarting the engine.
   */
  async triggerScan(profileId: number): Promise<number> {
    // Always fetch fresh from DB so pattern/filter changes take effect
    const freshProfile = getProfileById(profileId);
    if (!freshProfile) {
      throw new Error(`Profile ${profileId} not found`);
    }

    // Ensure watcher is running (addProfile is a no-op if already added)
    if (!this.watcherManager.isWatching(profileId)) {
      this.addProfile(freshProfile);
    }

    return this.watcherManager.triggerScan(profileId, (filePath, _staleProfile) => {
      this.handleFileDetected(filePath, freshProfile);
    }, freshProfile);
  }

  /**
   * Manually triggers a re-scan of the local promo folder for a profile.
   *
   * WHY: When a user changes the promo release filename template (or any other
   * promo-affecting config), they want to re-process existing promo files in the
   * local folder so the new template is applied. Without this, the only way to
   * re-process is to manually delete each file and drop it back into the folder.
   *
   * Behavior:
   *  - Always fetches a fresh profile from DB (same rationale as triggerScan).
   *  - Walks profile.promo.localPath using profile.promo.filePattern.
   *  - Date filter (profile.source.dateFilter) IS respected, so users on
   *    "today_future" only get current/future promos re-processed.
   *  - The promo skip-set is intentionally bypassed (manual re-process means
   *    "I want this even if I've seen it before").
   *  - Each match is routed through handleLocalPromoDetected, which builds a
   *    promoProfile (so promo.releaseFilename / exportOverride apply) and queues it.
   *
   * @returns Number of promo files dispatched for re-processing.
   */
  async triggerPromoScan(profileId: number): Promise<number> {
    // Always fetch fresh from DB so promo pattern/config changes take effect
    const freshProfile = getProfileById(profileId);
    if (!freshProfile) {
      throw new Error(`Profile ${profileId} not found`);
    }

    if (!this.watcherManager.isWatching(profileId)) {
      this.addProfile(freshProfile);
    }

    return this.watcherManager.triggerPromoScan(profileId, (filePath, _staleProfile) => {
      this.handleLocalPromoDetected(filePath, freshProfile);
    }, freshProfile);
  }

  /**
   * Runs ONE promo again from its source file, with the show's current settings.
   *
   * WHY the queued copy is left alone here: when the new copy is ready,
   * addToQueue() replaces the waiting one in a single step. If the new run
   * fails (unreadable file, FTP down), the operator still has the old promo
   * rather than nothing.
   *
   * WHY the date filter is not applied to a local file: the operator picked
   * this exact promo, so its date is not a reason to skip it.
   *
   * @param profileId - The show.
   * @param airdate - The promo's air date, YYYY-MM-DD.
   * @returns Where it is being run from, and the source file's name.
   * @throws Error with a message meant for the operator when it cannot be run.
   */
  async restartPromo(
    profileId: number,
    airdate: string
  ): Promise<{ from: "folder" | "server"; filename: string }> {
    const profile = getProfileById(profileId);
    if (!profile) throw new Error("This show no longer exists.");
    if (!profile.promo?.enabled) throw new Error("Promos are switched off for this show.");

    const folder = profile.promo.localPath;
    if (folder) {
      let names: string[];
      try {
        names = fs.readdirSync(folder);
      } catch (err) {
        console.warn(`[Engine] Promo folder not readable for "${profile.name}":`, err);
        throw new Error(`The promo folder cannot be reached: ${folder}`);
      }
      // Newest first: a corrected file saved beside the first one is the one wanted.
      const candidates = findPromoFilesForAirdate(names, profile, airdate)
        .map((name) => path.join(folder, name))
        .map((file) => ({ file, stat: fs.statSync(file, { throwIfNoEntry: false }) }))
        .filter((c) => c.stat?.isFile())
        .sort((a, b) => (b.stat?.mtimeMs ?? 0) - (a.stat?.mtimeMs ?? 0));
      if (candidates.length === 0) {
        throw new Error(`No promo file for ${airdate} was found in ${folder}`);
      }
      this.handleLocalPromoDetected(candidates[0].file, profile);
      return { from: "folder", filename: path.basename(candidates[0].file) };
    }

    const isRemote = profile.source.type === "ftp" || profile.source.type === "sftp";
    if (!isRemote || !profile.promo.remotePath) {
      throw new Error("This show has no promo folder or promo server path to run the promo from again.");
    }
    // The poller only fetches promos dated today or later, so clearing the
    // record of an older one would do nothing while looking like it worked.
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    if (airdate < today) {
      throw new Error("This promo's air date has passed, so it will not be downloaded again.");
    }
    const names = findPromoFilesForAirdate(getPromoHistoryFilenames(profileId), profile, airdate);
    if (names.length === 0) {
      throw new Error(`There is no record of downloading a promo for ${airdate}.`);
    }
    for (const name of names) deletePromoHistoryByFilename(profileId, name);
    // Not awaited: a poll can take minutes. If it fails, the next scheduled
    // poll fetches the file, because its download record is gone.
    this.triggerPoll(profileId).catch((err) =>
      console.error(`[Engine] Poll to restart a promo failed for "${profile.name}":`, err)
    );
    return { from: "server", filename: names[0] };
  }

  /**
   * Manually triggers an FTP poll for a profile.
   */
  async triggerPoll(profileId: number): Promise<void> {
    let profile = this.profiles.get(profileId);

    // If profile not in engine's Map, try to fetch from database
    // This handles profiles created after engine start or profiles that were inactive
    if (!profile) {
      const dbProfile = getProfileById(profileId);
      if (!dbProfile) {
        throw new Error(`Profile ${profileId} not found`);
      }
      // Add to engine so future triggers work without DB lookup
      this.addProfile(dbProfile);
      profile = dbProfile;
    }

    await this.ftpPoller.triggerPoll(profileId, async (pollProfile, files) => {
      await this.handleFtpFiles(pollProfile, files);
    });
  }

  /**
   * Handles a file detected by a watcher.
   */
  private handleFileDetected(filePath: string, profile: IShowProfile, skipDedup = false): void {
    console.log(`[Engine] File detected: ${filePath} for "${profile.name}"`);

    if (!skipDedup && this.shouldSkipDueToExistingScheduledProgram(profile, filePath)) {
      return;
    }

    // Add to the processing queue
    this.jobQueue.addJob(profile, filePath);

    // Record in download_history for skip-set dedup on next startup (folder sources only).
    // WHY after addJob: recording BEFORE addJob means a crash before processing would
    // cause the file to be permanently skipped on restart. Recording after means addJob
    // succeeded and the file is at least queued. If processing fails, the file stays
    // in history — this is intentional to prevent infinite re-processing loops. The
    // Force Re-process feature (skipDedup=true) handles the manual retry case.
    if (profile.source.type === "folder") {
      try {
        const filename = path.basename(filePath);
        const stats = fs.statSync(filePath);
        const mtime = String(Math.floor(stats.mtimeMs / 1000));
        recordDownload(profile.id, filename, mtime, filePath, "main");
      } catch (err) {
        // Recording failure should never block processing
        console.warn("[Engine] Failed to record folder file in history:", err);
      }
    }

    // Check for promo file if enabled (suffix-mode fallback — localPath mode
    // uses a dedicated watcher wired via handleLocalPromoDetected).
    if (profile.promo.enabled && !profile.promo.localPath) {
      this.checkForPromo(filePath, profile);
    }
  }

  /**
   * Handles a promo file detected by the dedicated local promo folder watcher.
   *
   * WHY separate from handleFileDetected: promo files bypass the scheduled-dedupe
   * check (which is meant for main show dedupe) and need the buildPromoProfile
   * override so downstream processing uses promo.exportOverride and promo.releaseFilename.
   */
  private handleLocalPromoDetected(filePath: string, profile: IShowProfile): void {
    console.log(`[Engine] Local promo detected: ${filePath} for "${profile.name}"`);

    const promoProfile = this.buildPromoProfile(profile);
    this.jobQueue.addJob(promoProfile, filePath, { isPromoFile: true });

    // Record in download_history (source="promo") so a restart doesn't re-process
    // the same file. WHY after addJob: see the comment in handleFileDetected above —
    // recording before addJob could cause a file to be permanently skipped if the
    // enqueue throws.
    try {
      const filename = path.basename(filePath);
      const stats = fs.statSync(filePath);
      const mtime = String(Math.floor(stats.mtimeMs / 1000));
      recordDownload(profile.id, filename, mtime, filePath, "promo");
    } catch (err) {
      console.warn("[Engine] Failed to record promo file in history:", err);
    }
  }

  /**
   * Writes the download_history row for an FTP/SFTP file, AFTER its fate is
   * decided (job queued, or deliberately skipped).
   *
   * WHY here and not in the poller: the poller used to record history the
   * moment a file landed on disk, but jobs are only created once the whole
   * poll (all main files, then all promos) has finished. A restart in that
   * window left history with no job, and dedupe skipped the file forever —
   * that is how Music To You's Jul 6–9 episodes were lost. Recording after
   * addJob() means "in history" always implies "a job row exists"; jobs that
   * a restart then interrupts are released by resetStaleActiveJobs().
   *
   * Edge case: if addJob() throws, this is never reached, so the file has no
   * history and the next poll downloads it again.
   *
   * @param profile - The parent show profile (history is keyed by its id, even for promos)
   * @param file - The downloaded file as reported by the poller
   * @param sourceType - "main" or "promo"; keeps the two dedupe sets separate
   */
  private recordFtpDownload(
    profile: IShowProfile,
    file: DownloadedFile,
    sourceType: "main" | "promo"
  ): void {
    try {
      recordDownload(profile.id, file.filename, file.remoteMtime, file.localPath, sourceType);
    } catch (err) {
      // Recording failure must never block processing. Worst case the file is
      // downloaded again on the next poll, which is the safe direction to fail.
      console.warn(`[Engine] Failed to record ${file.filename} in download history:`, err);
    }
  }

  /**
   * Handles files downloaded from FTP/SFTP.
   */
  private async handleFtpFiles(profile: IShowProfile, files: DownloadedFile[]): Promise<void> {
    console.log(`[Engine] Downloaded ${files.length} files for "${profile.name}"`);
    // WHY parallel sink: ring buffer backs the Mission Control ticker without
    // replacing the existing console.log line used for process/debug logging.
    this.pushActivity({
      at: new Date().toISOString(),
      level: "info",
      category: "download",
      profileId: profile.id,
      profileName: profile.name,
      message: `Downloaded ${files.length} file${files.length === 1 ? "" : "s"} for "${profile.name}"`,
    });

    for (const file of files) {
      if (file.isPromoFile) {
        // FTP-sourced promo: add directly to job queue with promo overrides.
        // Skip checkForPromo() — this file IS the promo.
        console.log(`[Engine] Promo file from FTP: ${file.filename} for "${profile.name}"`);
        const promoProfile = this.buildPromoProfile(profile);
        this.jobQueue.addJob(promoProfile, file.localPath, { isPromoFile: true });
        this.recordFtpDownload(profile, file, "promo");
        continue;
      }

      // Main file: normal processing
      if (!file.scheduledDedupePassed && this.shouldSkipDueToExistingScheduledProgram(profile, file.localPath)) {
        // WHY still record: this file was deliberately not queued (its airdate
        // already has a program). Without a history row every poll would
        // download it again just to skip it again.
        this.recordFtpDownload(profile, file, "main");
        continue;
      }

      this.jobQueue.addJob(profile, file.localPath);
      this.recordFtpDownload(profile, file, "main");

      // Check for suffix-based promo (legacy fallback for profiles without FTP promo source)
      if (profile.promo.enabled) {
        this.checkForPromo(file.localPath, profile);
      }
    }
  }

  /**
   * Builds a modified profile for processing a promo file.
   *
   * Overrides three things from the parent profile:
   *  1. source.filePattern → promo.filePattern so token extraction ({year}, {month}, {day})
   *     works against the promo filename instead of the main show's filename pattern.
   *  2. audio / export → promo-specific overrides if configured.
   *  3. metadata.renaming → promo.releaseFilename so the output file gets its own name
   *     and doesn't overwrite the main show file on release.
   */
  private buildPromoProfile(profile: IShowProfile): IShowProfile {
    const promoProfile: IShowProfile = {
      ...profile,
      source: {
        ...profile.source,
        // WHY: The promo filename (e.g. MTYX_MTP5_04-17-26.mp2) won't match the main
        // show's filePattern (e.g. for MTYD_... files). Without this override, token
        // extraction fails and {year}/{month}/{day} remain as literal text in the output name.
        filePattern: profile.promo.filePattern || profile.source.filePattern,
      },
      audio: profile.promo.processingOverride || profile.audio,
      export: profile.promo.exportOverride || profile.export,
    };

    // Build metadata with promo-specific overrides layered on top of the main config.
    // The field-level overlay (title/artist/cutId/cart.*) is shared with the
    // manual-cue reinject path via applyPromoMetadataOverlay so both paths
    // produce identical chunks. Renaming templates are engine-only, so they
    // stay here.
    const overlaid = applyPromoMetadataOverlay(
      profile.metadata,
      profile.promo.metadataOverride
    );
    promoProfile.metadata = {
      ...overlaid,
      renaming: {
        ...profile.metadata.renaming,
        // Override renaming when a promo-specific release filename is set
        ...(profile.promo.releaseFilename && {
          holdingTemplate: profile.promo.releaseFilename,
          releaseTemplate: profile.promo.releaseFilename,
        }),
      },
    };

    return promoProfile;
  }

  /**
   * Checks for an associated promo file.
   */
  private checkForPromo(mainFilePath: string, profile: IShowProfile): void {
    const ext = path.extname(mainFilePath);
    const base = path.basename(mainFilePath, ext);
    const dir = path.dirname(mainFilePath);

    // Look for file with promo suffix
    const promoFilename = `${base}${profile.promo.suffix}${ext}`;
    const promoPath = path.join(dir, promoFilename);

    if (fs.existsSync(promoPath)) {
      console.log(`[Engine] Promo file found: ${promoFilename}`);

      const promoProfile = this.buildPromoProfile(profile);

      // WHY isPromoFile: true — processJob() uses this flag to decide whether to
      // run tag mixing after the normal audio pipeline. Without the flag, a promo
      // file would be indistinguishable from a main show file inside the job queue.
      this.jobQueue.addJob(promoProfile, promoPath, { isPromoFile: true });
    }
  }

  /**
   * Processes a single job.
   *
   * WHY we parse the filename once and thread through:
   *   buildOutputPaths, injectMetadata, handleHoldRelease, and addToCalendarForConfirmation
   *   all previously called parseFilenameTokens() independently for the same inputPath.
   *   Parsing once and passing the result eliminates 3 redundant regex compilations per file
   *   and ensures all template substitutions draw from the same consistent token map.
   */
  private async processJob(
    job: QueuedJob,
    onProgress: (percent: number) => void
  ): Promise<{ success: boolean; durationSeconds: number; error?: string }> {
    const profile = job.profile;
    const inputPath = job.inputPath;
    const inputBase = path.basename(inputPath, path.extname(inputPath));

    // Parse ONCE for the entire chain — all downstream calls receive this match + token map.
    // WHY promo pattern first for promo jobs: pattern-detected promos (e.g.
    // "ShowPromo_MMDDYY.wav" in a separate pool folder) do NOT match the main
    // source pattern, so parsing them against it yields a null match — losing
    // the airdate and mis-dating the calendar entry to the processing day.
    // Suffix-mode promos have no promo filePattern and fall back to the source
    // pattern as before.
    const promoPattern = job.isPromoFile ? profile.promo?.filePattern : undefined;
    const sourceMatch = promoPattern
      ? (parseFilenameTokens(path.basename(inputPath), promoPattern) ??
        parseFilenameTokens(path.basename(inputPath), profile.source.filePattern))
      : parseFilenameTokens(path.basename(inputPath), profile.source.filePattern);
    const sourceTokens = buildTokenMap(sourceMatch, inputBase, profile);

    // Build output paths.
    // WHY pass isPromoFile: promos with the "immediate" strategy go straight to the
    // export folder and need their releaseFilename template applied at write time —
    // independent of the main show's Hold & Release setting. Without this flag, an
    // immediate promo on a show with Hold & Release ends up keeping the input
    // filename instead of the user-supplied promo template.
    const { outputPath, tempPath } = this.buildOutputPaths(
      inputPath,
      profile,
      sourceMatch,
      sourceTokens,
      Boolean(job.isPromoFile)
    );

    console.log(`[Engine] Processing: ${inputPath} → ${outputPath}`);
    // WHY parallel sink: ring buffer backs the Mission Control ticker without
    // replacing the existing console.log line used for process/debug logging.
    this.pushActivity({
      at: new Date().toISOString(),
      level: "info",
      category: "process",
      profileId: profile.id,
      profileName: profile.name,
      message: `Processing: ${path.basename(inputPath)}`,
    });

    try {
      // Process the audio file
      const result = await this.processing.processFile(inputPath, tempPath, profile, (progress) =>
        onProgress(progress.percent)
      );

      if (!result.success) {
        return {
          success: false,
          durationSeconds: 0,
          error: result.error,
        };
      }

      // ── Promo tag mixing (BEFORE metadata injection) ─────────────────────
      //
      // WHY before metadata: mixTagIntoPromo uses FFmpeg's -filter_complex with
      // -map [out], which rebuilds the WAV from scratch and does NOT forward
      // custom RIFF chunks (BWF BEXT, CART). Injecting metadata first and then
      // mixing would silently strip every broadcast tag from the final file.
      //
      // New order: mix audio first (on tempPath so the clean processFile output
      // is the input), then inject metadata once into the final outputPath.
      //
      // WHY non-fatal: a tag-mix failure should not discard a correctly processed
      // promo — the file still goes out, just without the tag overlay.
      //
      // WHY preMixOriginalPath: when the user rejects an auto-tagged mix on the
      // To-Do page, we revert the release_queue row to point at the original
      // unmixed file. We must snapshot tempPath *before* processTagMix overwrites
      // it, otherwise the original is lost.
      let preMixOriginalPath: string | null = null;
      // Result of the automated review of the tag mix (null when no mix ran).
      // Threaded into handleHoldRelease so a flagged mix is held for a person
      // even on an auto-approve profile.
      let tagReview: TagReviewRef | null = null;
      // WHY both "auto" and "fixed": both pre-mix during processing (only
      // "manual" defers to the user via the To-Do page). "fixed" uses the
      // stored manualCueSec directly; "auto" runs DSP/VAD to locate the cue.
      const preMixMethod = profile.promo?.tagMix?.detection?.method;
      if (
        job.isPromoFile &&
        profile.promo?.tagMix?.enabled &&
        profile.promo.tagMix.tagFile &&
        (preMixMethod === "auto" || preMixMethod === "fixed")
      ) {
        const originalCopy = `${tempPath}.original${path.extname(tempPath) || ".wav"}`;
        try {
          fs.copyFileSync(tempPath, originalCopy);
          preMixOriginalPath = originalCopy;
        } catch (copyErr) {
          console.warn(
            "[Engine] Could not snapshot pre-mix original; reject-to-manual path unavailable:",
            copyErr
          );
        }

        let mixReport: TagMixReport;
        try {
          const { PromoTagService } = await import("../services/promoTagService");
          const tagSvc = new PromoTagService();
          mixReport = await tagSvc.processTagMix(tempPath, profile.promo.tagMix);
          if (!mixReport.mixed) {
            console.warn(
              `[Engine] Tag mixing failed for promo "${path.basename(tempPath)}"; ` +
                "exporting without tag. Check tag file path and FFmpeg logs above."
            );
          }
        } catch (tagErr) {
          console.warn("[Engine] Tag mixing threw unexpectedly (non-fatal):", tagErr);
          mixReport = failedMixReport(
            `Tag mixing threw: ${tagErr instanceof Error ? tagErr.message : String(tagErr)}`
          );
        }
        tagReview = this.reviewAndRecordTagMix(profile, path.basename(job.inputPath), mixReport);
      }

      // Inject metadata for WAV files.
      // WHY after tag mixing: tag mixing rewrites the WAV via FFmpeg and strips
      // all non-standard RIFF chunks (BWF BEXT, CART). Injecting last guarantees
      // broadcast metadata survives in the final file regardless of whether tag
      // mixing ran.
      // WHY try-catch: metadata is valuable but never worth a corrupt file.
      if (profile.export.format === "wav") {
        try {
          this.injectMetadata(tempPath, outputPath, profile, sourceMatch, sourceTokens);
        } catch (metaErr) {
          console.error("[Engine] Metadata injection failed, using unmodified WAV:", metaErr);
          fs.copyFileSync(tempPath, outputPath);
        }
      } else {
        // For non-WAV, just move the temp file to output
        fs.copyFileSync(tempPath, outputPath);
      }

      // Clean up temp file
      if (fs.existsSync(tempPath) && tempPath !== outputPath) {
        fs.unlinkSync(tempPath);
      }

      // Hold & Release: If enabled, move to holding directory and add to queue
      const finalPath = await this.handleHoldRelease(
        outputPath, profile, sourceMatch, sourceTokens, Boolean(job.isPromoFile),
        preMixOriginalPath, tagReview
      );

      console.log(`[Engine] Completed: ${finalPath}`);
      // WHY parallel sink: ring buffer backs the Mission Control ticker without
      // replacing the existing console.log line used for process/debug logging.
      this.pushActivity({
        at: new Date().toISOString(),
        level: "info",
        category: "process",
        profileId: profile.id,
        profileName: profile.name,
        message: `Completed: ${path.basename(finalPath)}`,
      });

      return {
        success: true,
        durationSeconds: result.durationSeconds,
      };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      console.error(`[Engine] Error processing ${inputPath}:`, error);
      // WHY parallel sink: ring buffer backs the Mission Control ticker without
      // replacing the existing console.error line used for process/debug logging.
      this.pushActivity({
        at: new Date().toISOString(),
        level: "error",
        category: "error",
        profileId: profile.id,
        profileName: profile.name,
        message: `Error processing ${path.basename(inputPath)}: ${error}`,
      });

      return {
        success: false,
        durationSeconds: 0,
        error,
      };
    }
  }

  /**
   * Injects BWF/CART metadata into the output file.
   *
   * @param match  - Pre-computed match from parseFilenameTokens() (threaded from processJob)
   * @param tokens - Pre-built token map from buildTokenMap() (threaded from processJob)
   *
   * WHY threaded params: previously called parseFilenameTokens() itself, duplicating the
   * work already done at the top of processJob. Accepting pre-computed values eliminates
   * the redundant compilation and ensures consistent token behaviour across all templates.
   */
  private injectMetadata(
    tempPath: string,
    outputPath: string,
    profile: IShowProfile,
    match: RegExpMatchArray | null,
    tokens: Record<string, string>
  ): void {
    const title     = applyTemplate(profile.metadata.map.title,           tokens, match);
    const artist    = applyTemplate(profile.metadata.map.artist,          tokens, match);
    const cutId     = applyTemplate(profile.metadata.map.cutId,           tokens, match);
    // Resolve CART dates from profile templates, falling back to the airdate
    // extracted from the filename. Automation systems reject empty or invalid
    // date fields ("Invalid Active or Expiry date").
    //
    // WHY endDate defaults to same day: broadcast content typically expires at the
    // end of its airdate. Users can override via template (e.g. {year}-{month}-{day+7}).
    let startDate = applyTemplate(profile.metadata.cart.startDate || "", tokens, match);
    let endDate   = applyTemplate(profile.metadata.cart.endDate   || "", tokens, match);

    if (!startDate && tokens.year && tokens.month && tokens.day) {
      startDate = `${tokens.year}/${tokens.month}/${tokens.day}`;
    }
    if (!endDate && startDate && tokens.year && tokens.month && tokens.day) {
      // Default expiry: same day as airdate (expires at endTime, default 23:59)
      endDate = `${tokens.year}/${tokens.month}/${tokens.day}`;
    }

    // CART time fields: startTime defaults to midnight, endTime to 23:59
    const startTime = profile.metadata.cart.startTime || "00:00:00";
    const endTime   = profile.metadata.cart.endTime   || "23:59:00";

    const album   = applyTemplate(profile.metadata.additional?.album   || "", tokens, match);
    const year    = applyTemplate(profile.metadata.additional?.year    || "", tokens, match);
    const genre   = applyTemplate(profile.metadata.additional?.genre   || "", tokens, match);
    const comment = applyTemplate(profile.metadata.additional?.comment || "", tokens, match);

    // Diagnostic: log every resolved metadata value. Empty strings are shown as
    // <empty> so config issues (blank profile field, unresolved tokens) are
    // visible at a glance — Windows Explorer only displays LIST-INFO, which is
    // skipped entirely when title/artist/album/year/genre/comment are all blank.
    const v = (s: string) => (s ? `"${s}"` : "<empty>");
    console.log(
      `[Engine] Injecting metadata for "${path.basename(outputPath)}" (profile "${profile.name}"): ` +
      `title=${v(title)} artist=${v(artist)} cutId=${v(cutId)} ` +
      `category=${v(profile.metadata.cart.categoryId || "")} outcue=${v(profile.metadata.cart.outcue || "")} ` +
      `startDate=${v(startDate)} ${startTime} endDate=${v(endDate)} ${endTime} ` +
      `album=${v(album)} year=${v(year)} genre=${v(genre)} comment=${v(comment)}`
    );

    this.metadataService.injectMetadata(
      tempPath,
      outputPath,
      {
        description:         title,
        originator:          artist,
        originatorReference: cutId,
      },
      {
        title,
        artist,
        cutId,
        category: profile.metadata.cart.categoryId,
        outCue:   profile.metadata.cart.outcue,
        startDate,
        endDate,
        startTime,
        endTime,
      },
      { album, year, genre, comment }
    );
  }

  /**
   * Builds output paths for a file.
   *
   * @param match  - Pre-computed match from parseFilenameTokens() (threaded from processJob)
   * @param tokens - Pre-built token map from buildTokenMap() (threaded from processJob)
   */
  private buildOutputPaths(
    inputPath: string,
    profile: IShowProfile,
    match: RegExpMatchArray | null,
    tokens: Record<string, string>,
    isPromo = false
  ): { outputPath: string; tempPath: string } {
    const inputBase = path.basename(inputPath, path.extname(inputPath));
    let outputFilename = `${inputBase}.${profile.export.format}`;

    // Apply renaming when Hold & Release is NOT active (file goes directly to export path).
    // WHY: When Hold & Release IS active, holding uses holdingTemplate and the release
    // filename is applied by ReleaseScheduler at release time using releaseTemplate.
    //
    // EXCEPTION for promos: promos have their OWN release strategy (immediate / before_show)
    // that is independent of the main show's hold-release setting. For "immediate" promos
    // the file goes straight to the promo export folder, so the rename MUST be applied here
    // — otherwise the output keeps the input filename (e.g. "OrbitDailyProm_042126.wav")
    // instead of the user-supplied promo.releaseFilename template (e.g. "AIORPr-Wednesday").
    // For "before_show" promos handleHoldRelease re-applies the same template when moving
    // to holding (idempotent — buildPromoProfile sets holdingTemplate == releaseTemplate),
    // so applying it here is safe in both cases.
    const shouldUseHoldRelease =
      !isPromo && profile.schedule?.enabled && profile.source.release?.enabled;

    if (!shouldUseHoldRelease && profile.metadata.renaming?.releaseTemplate) {
      const nameWithoutExt = applyTemplate(profile.metadata.renaming.releaseTemplate, tokens, match);
      outputFilename = `${nameWithoutExt}.${profile.export.format}`;
    }

    const outputPath = path.join(profile.export.path, outputFilename);
    const tempPath = path.join(app.getPath("temp"), `bridge_${Date.now()}_${inputBase}.wav`);

    return { outputPath, tempPath };
  }

  /**
   * Handle Hold & Release logic.
   * If enabled, moves the processed file to the holding directory and schedules release.
   * Otherwise leaves the file in the final export path and records it in the calendar.
   *
   * @param match  - Pre-computed match from parseFilenameTokens() (threaded from processJob)
   * @param tokens - Pre-built token map from buildTokenMap() (threaded from processJob)
   *
   * WHY threaded params: previously parsed the source filename a third time here independently.
   */
  /**
   * Compute the initial tagging_state for a new promo row based on the
   * profile's tag-mix configuration.
   *
   * Returns null when the file is not a promo or tagging is disabled — in
   * that case the row inserts with tagging_state=NULL and flows through the
   * scheduler as today.
   *
   * @param reviewFlagged - true when the automated review of this promo's tag
   *   mix failed a check. Overrides autoApprove: "auto-approve" means "approve
   *   what passes review", never "approve without looking".
   */
  private computePromoTaggingState(
    profile: IShowProfile,
    isPromo: boolean,
    reviewFlagged = false
  ): "awaiting_verification" | "manual_pending" | "approved" | null {
    if (!isPromo) return null;
    const tm = profile.promo?.tagMix;
    if (!tm?.enabled) return null;
    // "manual" = per-promo user action via the To-Do page.
    // "auto" / "fixed" both pre-mix the tag during processing and follow
    // autoApprove to decide whether a verification step is still required.
    if (tm.detection?.method === "manual") return "manual_pending";
    return tm.autoApprove && !reviewFlagged ? "approved" : "awaiting_verification";
  }

  /**
   * Runs the automated review on a finished tag mix, stores it, and raises
   * the alarm when an auto-approve profile's promo is being held.
   *
   * WHY the email: a profile on auto-approve is one nobody expects to check.
   * Holding its promo silently would trade "a bad promo aired" for "no promo
   * aired and nobody knew". The alert reuses the processing-error email (and
   * its per-profile rate limit) so it needs no new settings.
   *
   * Never throws — a failure here must not fail the promo's processing job.
   * If the review itself cannot run, the promo is treated as flagged.
   *
   * @param profile - the promo's (already promo-overridden) profile
   * @param filename - source promo filename, for the audit trail and alerts
   * @param report - measurements from PromoTagService.processTagMix
   * @returns the stored review id (null if storing failed) and whether it was flagged
   */
  private reviewAndRecordTagMix(
    profile: IShowProfile,
    filename: string,
    report: TagMixReport
  ): TagReviewRef {
    try {
      const review = reviewTagMix(report, getReviewHistory(profile.id));
      const flagged = review.verdict === "flag";
      const autoApprove = Boolean(profile.promo?.tagMix?.autoApprove);
      const id = recordTagReview(
        profile.id,
        filename,
        review,
        !flagged && autoApprove ? "auto_approved" : "pending"
      );

      if (!flagged) {
        console.log(`[Engine] Tag review passed for "${filename}" (${profile.name})`);
        return { id, flagged };
      }

      const reasons = failedCheckDetails(review);
      console.warn(
        `[Engine] Tag review FLAGGED "${filename}" (${profile.name}) — held for verification: ` +
          reasons.join(" | ")
      );
      this.pushActivity({
        at: new Date().toISOString(),
        level: "warn",
        category: "process",
        profileId: profile.id,
        profileName: profile.name,
        message: `Promo held for review: ${reasons[0] ?? "automated check failed"}`,
      });
      if (autoApprove) {
        getEmailService()
          .sendProcessingErrorAlert(
            profile,
            filename,
            "This promo was NOT auto-approved. The automated tag review held it for a person " +
              "to check on the To Do page before it can be released:\n- " +
              reasons.join("\n- ")
          )
          .catch((err) => console.error("[Engine] Failed to send tag-review alert:", err));
      }
      return { id, flagged };
    } catch (err) {
      console.error("[Engine] Tag review could not run; holding promo for verification:", err);
      return { id: null, flagged: true };
    }
  }

  /**
   * Move a pre-mix original file into the holding directory so it survives
   * alongside the mixed output. Used for the "reject → revert to manual"
   * workflow. Non-fatal: if the move fails we return null and the reject
   * path will be unavailable for this particular file.
   */
  private async stashOriginalInHolding(
    preMixPath: string,
    holdingDir: string,
    mixedHoldingFilename: string
  ): Promise<string | null> {
    try {
      const ext = path.extname(mixedHoldingFilename) || ".wav";
      const base = path.basename(mixedHoldingFilename, ext);
      const originalHoldingPath = path.join(holdingDir, `${base}.original${ext}`);
      try {
        fs.renameSync(preMixPath, originalHoldingPath);
      } catch (err: any) {
        if (err.code === "EXDEV") {
          fs.copyFileSync(preMixPath, originalHoldingPath);
          fs.unlinkSync(preMixPath);
        } else {
          throw err;
        }
      }
      return originalHoldingPath;
    } catch (err) {
      console.warn("[Engine] Failed to stash pre-mix original into holding:", err);
      try {
        if (fs.existsSync(preMixPath)) fs.unlinkSync(preMixPath);
      } catch {
        /* best-effort cleanup */
      }
      return null;
    }
  }

  private async handleHoldRelease(
    outputPath: string,
    profile: IShowProfile,
    match: RegExpMatchArray | null,
    tokens: Record<string, string>,
    isPromo = false,
    preMixOriginalPath: string | null = null,
    tagReview: TagReviewRef | null = null
  ): Promise<string> {
    const releaseConfig  = profile.source?.release;
    const scheduleConfig = profile.schedule;

    // ── Promo immediate release ────────────────────────────────────────
    // WHY: Promos are meant to air BEFORE the show to promote it. The default
    // behavior is to release immediately so automation systems can start airing
    // the promo right away. The user can opt into scheduled release via
    // "before_show" strategy instead.
    //
    // WHY no copy/unlink: `outputPath` was built by buildOutputPaths() using
    // `profile.export.path`, and `buildPromoProfile()` already swapped in
    // `promo.exportOverride` for that field. So the file is ALREADY in its
    // final export folder — a copy-then-unlink here would be a no-op copy
    // followed by destroying the result. (Previous version of this code did
    // exactly that and deleted the promo file.)
    if (isPromo) {
      const promoStrategy = profile.promo.releaseStrategy ?? "smart";

      // Holding filenames must be unique per airdate, otherwise same-weekday
      // promos from different weeks (e.g. this Monday & next Monday both using
      // "AIORPr-{dayOfWeek}") collide on disk — the second write overwrites
      // the first, leaving two DB rows pointing at one file with the wrong
      // metadata. We prefix with the parsed airdate; the release scheduler
      // re-derives the final export filename from profile.promo.releaseFilename
      // at release time, so the user's template still drives what lands in
      // automation.
      const parsedAirdate = extractAirdate(match);
      const uniquifyHoldingName = (name: string): string => {
        if (!parsedAirdate) return name;
        const datePart = parsedAirdate.split("T")[0];
        if (!datePart || name.startsWith(`${datePart}__`)) return name;
        return `${datePart}__${name}`;
      };

      // ── Promo smart release ─────────────────────────────────────────────
      // WHY: Users want to get ahead on promos for future weeks without
      // overwriting the current week's rotation. Smart = immediate if the
      // airdate is in the current calendar week (Mon–Sun containing today);
      // otherwise hold until airdate − 6 days @ 00:00 (the day after the
      // same weekday in the preceding week, preserving the 5-day slot).
      if (promoStrategy === "smart") {
        const smartReleaseTime = this.calculateSmartPromoReleaseTime(parsedAirdate);
        const releaseIsNow = new Date(smartReleaseTime).getTime() <= Date.now() + 1000;
        const taggingState = this.computePromoTaggingState(profile, true, tagReview?.flagged);

        // Every smart-strategy promo routes through holding + the scheduler —
        // auto-approved files just have taggingState='approved' and release_time=now,
        // so the scheduler picks them up on its next tick and applies the release
        // template/destination exactly like a user-approved file. Keeping one flow
        // (instead of branching auto-approve off to addToCalendarForConfirmation)
        // guarantees identical final naming, destination, and tracking across both
        // paths and avoids orphaning the pre-mix original in OS temp.
        if (releaseIsNow) {
          const { ReleaseScheduler } = await import("./release-scheduler");
          const holdingDir = ReleaseScheduler.getHoldingDirectory();
          const filename = uniquifyHoldingName(path.basename(outputPath));
          const holdingPath = path.join(holdingDir, filename);
          try {
            fs.renameSync(outputPath, holdingPath);
          } catch (err: any) {
            if (err.code === "EXDEV") {
              fs.copyFileSync(outputPath, holdingPath);
              fs.unlinkSync(outputPath);
            } else {
              throw err;
            }
          }

          // Only stash the .original sidecar when a user-reject path exists.
          // Auto-approved files can't be rejected from the ToDo UI, so keeping
          // the sidecar just litters holding and orphans a file after release.
          let originalHoldingPath: string | null = null;
          const needsRejectPath = taggingState && taggingState !== "approved";
          if (preMixOriginalPath) {
            if (needsRejectPath) {
              originalHoldingPath = await this.stashOriginalInHolding(
                preMixOriginalPath, holdingDir, filename
              );
            } else {
              try { if (fs.existsSync(preMixOriginalPath)) fs.unlinkSync(preMixOriginalPath); }
              catch { /* best-effort */ }
            }
          }

          await ReleaseScheduler.addToQueue(
            profile.id, holdingPath, parsedAirdate, new Date().toISOString(),
            {
              replaceExisting: true,
              isPromo: true,
              taggingState: taggingState ?? undefined,
              taggedFilePath:
                taggingState === "manual_pending" ? null : holdingPath,
              originalFilePath: originalHoldingPath ?? holdingPath,
              tagReviewId: tagReview?.id ?? null,
            }
          );
          console.log(
            `[Engine] Smart promo (current week) queued for release (state=${taggingState ?? "none"}) → ${holdingPath}`
          );
          return holdingPath;
        }

        // Future week — route through holding with the computed release time.
        try {
          const { ReleaseScheduler } = await import("./release-scheduler");
          const holdingDir = ReleaseScheduler.getHoldingDirectory();

          let filename = path.basename(outputPath);
          const renaming = profile.metadata.renaming;
          if (renaming?.holdingTemplate) {
            const ext = path.extname(filename);
            const nameWithoutExt = applyTemplate(renaming.holdingTemplate, tokens, match);
            filename = nameWithoutExt.endsWith(ext) ? nameWithoutExt : `${nameWithoutExt}${ext}`;
          }
          filename = uniquifyHoldingName(filename);

          const holdingPath = path.join(holdingDir, filename);
          console.log(`[Engine] Smart promo (future week): holding until ${smartReleaseTime} → ${holdingPath}`);
          try {
            fs.renameSync(outputPath, holdingPath);
          } catch (err: any) {
            if (err.code === "EXDEV") {
              fs.copyFileSync(outputPath, holdingPath);
              fs.unlinkSync(outputPath);
            } else {
              throw err;
            }
          }

          const taggingState = this.computePromoTaggingState(profile, true, tagReview?.flagged);
          let originalHoldingPath: string | null = null;
          if (preMixOriginalPath) {
            const needsRejectPath = taggingState && taggingState !== "approved";
            if (needsRejectPath) {
              originalHoldingPath = await this.stashOriginalInHolding(
                preMixOriginalPath, holdingDir, filename
              );
            } else {
              try { if (fs.existsSync(preMixOriginalPath)) fs.unlinkSync(preMixOriginalPath); }
              catch { /* best-effort */ }
            }
          }

          await ReleaseScheduler.addToQueue(
            profile.id, holdingPath, parsedAirdate, smartReleaseTime,
            {
              replaceExisting: true,
              isPromo: true,
              taggingState: taggingState ?? undefined,
              taggedFilePath:
                !taggingState || taggingState === "manual_pending" ? null : holdingPath,
              originalFilePath: originalHoldingPath ?? holdingPath,
              tagReviewId: tagReview?.id ?? null,
            }
          );
          console.log(`[Engine] Smart promo scheduled for release at ${smartReleaseTime}, state=${taggingState ?? "none"}`);
          // WHY parallel sink: ring buffer backs the Mission Control ticker without
          // replacing the existing console.log line used for process/debug logging.
          this.pushActivity({
            at: new Date().toISOString(),
            level: "info",
            category: "release",
            profileId: profile.id,
            profileName: profile.name,
            message: `Smart promo scheduled for release at ${smartReleaseTime}`,
          });
          return holdingPath;
        } catch (error) {
          console.error("[Engine] Smart promo scheduling failed:", error);
          // WHY parallel sink: ring buffer backs the Mission Control ticker without
          // replacing the existing console.error line used for process/debug logging.
          this.pushActivity({
            at: new Date().toISOString(),
            level: "error",
            category: "error",
            profileId: profile.id,
            profileName: profile.name,
            message: `Smart promo scheduling failed: ${error instanceof Error ? error.message : String(error)}`,
          });
          await this.addToCalendarForConfirmation(profile, outputPath, match, true);
          return outputPath;
        }
      }

      if (promoStrategy === "immediate") {
        const taggingState = this.computePromoTaggingState(profile, true, tagReview?.flagged);
        // WHY: If taggingState requires user action, we must route through
        // the holding directory so the file isn't already "released" on
        // disk while we're waiting for the user to approve it.
        if (taggingState && taggingState !== "approved") {
          const { ReleaseScheduler } = await import("./release-scheduler");
          const holdingDir = ReleaseScheduler.getHoldingDirectory();
          const filename = uniquifyHoldingName(path.basename(outputPath));
          const holdingPath = path.join(holdingDir, filename);
          try {
            fs.renameSync(outputPath, holdingPath);
          } catch (err: any) {
            if (err.code === "EXDEV") {
              fs.copyFileSync(outputPath, holdingPath);
              fs.unlinkSync(outputPath);
            } else {
              throw err;
            }
          }

          let originalHoldingPath: string | null = null;
          if (preMixOriginalPath) {
            originalHoldingPath = await this.stashOriginalInHolding(
              preMixOriginalPath, holdingDir, filename
            );
          }

          await ReleaseScheduler.addToQueue(
            profile.id, holdingPath,
            extractAirdate(match),
            new Date().toISOString(),
            {
              // WHY replaceExisting: re-processing a promo (via triggerPromoScan or
              // a watcher re-fire) overwrites the file in holding. Without this
              // flag, the old DB row survives alongside a new awaiting_verification
              // row. If the old row was already 'approved' from a prior run, the
              // scheduler releases the (now-overwritten) file out from under the
              // fresh row — leaving the ToDo UI pointing at a path that was just
              // moved. "latest wins" is the correct semantic for re-processing.
              replaceExisting: true,
              isPromo: true,
              taggingState,
              taggedFilePath: taggingState === "manual_pending" ? null : holdingPath,
              originalFilePath: originalHoldingPath ?? holdingPath,
              tagReviewId: tagReview?.id ?? null,
            }
          );
          console.log(`[Engine] Promo held pending user action (${taggingState}) → ${holdingPath}`);
          return holdingPath;
        }

        // Auto-approve / no-tag path: file already at export; clean up any
        // pre-mix original left over in OS temp so it doesn't leak.
        if (preMixOriginalPath) {
          try { if (fs.existsSync(preMixOriginalPath)) fs.unlinkSync(preMixOriginalPath); }
          catch { /* best-effort */ }
        }
        console.log(`[Engine] Promo released immediately → ${outputPath}`);
        await this.addToCalendarForConfirmation(profile, outputPath, match, true);
        return outputPath;
      }
      // promoStrategy === "before_show": schedule release N hours before the show's airtime.
      // WHY separate path: the main show might not have Hold & Release enabled, but the
      // user explicitly asked for scheduled promo release. We use the show's schedule to
      // calculate when to release the promo, and route through the normal hold pipeline.
      if (promoStrategy === "before_show" && scheduleConfig?.enabled) {
        try {
          const { ReleaseScheduler } = await import("./release-scheduler");
          const holdingDir = ReleaseScheduler.getHoldingDirectory();

          let filename = path.basename(outputPath);
          const renaming = profile.metadata.renaming;
          if (renaming?.holdingTemplate) {
            const ext = path.extname(filename);
            const nameWithoutExt = applyTemplate(renaming.holdingTemplate, tokens, match);
            filename = nameWithoutExt.endsWith(ext) ? nameWithoutExt : `${nameWithoutExt}${ext}`;
          }
          filename = uniquifyHoldingName(filename);

          const holdingPath = path.join(holdingDir, filename);
          console.log(`[Engine] Promo before_show: Moving to holding → ${holdingPath}`);
          try {
            fs.renameSync(outputPath, holdingPath);
          } catch (err: any) {
            if (err.code === "EXDEV") {
              fs.copyFileSync(outputPath, holdingPath);
              fs.unlinkSync(outputPath);
            } else {
              throw err;
            }
          }

          // Calculate release time: airtime minus releaseHoursBefore
          const parsedAirdate = extractAirdate(match);
          const hoursBefore = profile.promo.releaseHoursBefore ?? 24;
          const releaseTime = this.calculatePromoReleaseTime(
            parsedAirdate, scheduleConfig.daySchedule, hoursBefore
          );

          const taggingState = this.computePromoTaggingState(profile, true, tagReview?.flagged);
          let originalHoldingPath: string | null = null;
          if (preMixOriginalPath) {
            const needsRejectPath = taggingState && taggingState !== "approved";
            if (needsRejectPath) {
              originalHoldingPath = await this.stashOriginalInHolding(
                preMixOriginalPath, holdingDir, filename
              );
            } else {
              try { if (fs.existsSync(preMixOriginalPath)) fs.unlinkSync(preMixOriginalPath); }
              catch { /* best-effort */ }
            }
          }

          await ReleaseScheduler.addToQueue(
            profile.id, holdingPath, parsedAirdate, releaseTime,
            {
              // Same "latest wins" reasoning as the immediate promo path above —
              // re-processing must not leave a stale old row that the scheduler
              // can release against the new file in holding.
              replaceExisting: true,
              isPromo: true,
              taggingState: taggingState ?? undefined,
              taggedFilePath:
                !taggingState || taggingState === "manual_pending" ? null : holdingPath,
              originalFilePath: originalHoldingPath ?? holdingPath,
              tagReviewId: tagReview?.id ?? null,
            }
          );

          console.log(`[Engine] Promo scheduled for release at ${releaseTime} (${hoursBefore}h before airtime), state=${taggingState ?? "none"}`);
          // WHY parallel sink: ring buffer backs the Mission Control ticker without
          // replacing the existing console.log line used for process/debug logging.
          this.pushActivity({
            at: new Date().toISOString(),
            level: "info",
            category: "release",
            profileId: profile.id,
            profileName: profile.name,
            message: `Promo scheduled for release at ${releaseTime} (${hoursBefore}h before airtime)`,
          });
          return holdingPath;
        } catch (error) {
          console.error("[Engine] Promo before_show scheduling failed:", error);
          // WHY parallel sink: ring buffer backs the Mission Control ticker without
          // replacing the existing console.error line used for process/debug logging.
          this.pushActivity({
            at: new Date().toISOString(),
            level: "error",
            category: "error",
            profileId: profile.id,
            profileName: profile.name,
            message: `Promo before_show scheduling failed: ${error instanceof Error ? error.message : String(error)}`,
          });
          // Fall through to calendar-only tracking
        }
      }

      // before_show without schedule enabled — just track in calendar
      await this.addToCalendarForConfirmation(profile, outputPath, match, true);
      return outputPath;
    }

    // If Hold & Release not enabled, still add to calendar for tracking
    if (!releaseConfig?.enabled || !scheduleConfig?.enabled) {
      await this.addToCalendarForConfirmation(profile, outputPath, match);
      return outputPath;
    }

    try {
      const { ReleaseScheduler } = await import("./release-scheduler");

      // Get holding directory
      const holdingDir = ReleaseScheduler.getHoldingDirectory();

      // Determine holding filename
      let filename = path.basename(outputPath);
      const renaming = profile.metadata.renaming;

      if (renaming?.holdingTemplate) {
        const ext = path.extname(filename);
        const nameWithoutExt = applyTemplate(renaming.holdingTemplate, tokens, match);
        // Ensure extension is preserved
        filename = nameWithoutExt.endsWith(ext) ? nameWithoutExt : `${nameWithoutExt}${ext}`;
      }

      const holdingPath = path.join(holdingDir, filename);

      // Move file to holding directory.
      // WHY copyFileSync + unlinkSync: renameSync fails with EXDEV when source
      // and destination are on different drives (e.g. O:\ → C:\).
      console.log(`[Engine] Hold & Release: Moving to holding → ${holdingPath}`);
      try {
        fs.renameSync(outputPath, holdingPath);
      } catch (err: any) {
        if (err.code === "EXDEV") {
          fs.copyFileSync(outputPath, holdingPath);
          fs.unlinkSync(outputPath);
        } else {
          throw err;
        }
      }

      // WHY shared extractAirdate: previously duplicated the padStart logic inline here.
      // Using the shared utility guarantees consistent YYYY-MM-DD formatting with the calendar.
      const parsedAirdate = extractAirdate(match);

      // Calculate release time based on strategy
      const releaseTime = this.calculateReleaseTime(
        parsedAirdate,
        scheduleConfig.daySchedule,
        releaseConfig,
        scheduleConfig.frequency
      );

      const taggingState = this.computePromoTaggingState(profile, isPromo, tagReview?.flagged);
      let originalHoldingPath: string | null = null;
      if (isPromo && preMixOriginalPath) {
        originalHoldingPath = await this.stashOriginalInHolding(
          preMixOriginalPath, path.dirname(holdingPath), path.basename(holdingPath)
        );
      }

      // Add to release queue
      await ReleaseScheduler.addToQueue(
        profile.id,
        holdingPath,
        parsedAirdate,
        releaseTime,
        {
          // WHY: Some profiles intentionally re-upload the same logical program repeatedly
          // (hourly rewrites). For those profiles, we want the calendar/release queue to
          // reflect "latest wins" rather than stacking duplicates.
          replaceExisting: Boolean(profile.source.forceRedownload || profile.source.watchForChanges),
          // WHY: At release time, the scheduler loads the original profile and would apply
          // the main show's releaseTemplate. This flag tells it to use promo.releaseFilename
          // and promo.exportOverride.path instead.
          isPromo,
          taggingState: taggingState ?? undefined,
          taggedFilePath:
            !taggingState || taggingState === "manual_pending" ? null : holdingPath,
          originalFilePath: isPromo ? (originalHoldingPath ?? holdingPath) : null,
          tagReviewId: tagReview?.id ?? null,
        }
      );

      console.log(`[Engine] Hold & Release: Scheduled for release at ${releaseTime}`);
      // WHY parallel sink: ring buffer backs the Mission Control ticker without
      // replacing the existing console.log line used for process/debug logging.
      this.pushActivity({
        at: new Date().toISOString(),
        level: "info",
        category: "release",
        profileId: profile.id,
        profileName: profile.name,
        message: `Scheduled for release at ${releaseTime}: ${path.basename(holdingPath)}`,
      });

      return holdingPath;
    } catch (error) {
      console.error(`[Engine] Hold & Release failed:`, error);
      // WHY parallel sink: ring buffer backs the Mission Control ticker without
      // replacing the existing console.error line used for process/debug logging.
      this.pushActivity({
        at: new Date().toISOString(),
        level: "error",
        category: "error",
        profileId: profile.id,
        profileName: profile.name,
        message: `Hold & Release failed: ${error instanceof Error ? error.message : String(error)}`,
      });
      return outputPath; // Fallback to original output path
    }
  }

  /**
   * Adds a processed file to the release queue for calendar tracking.
   * Used when Hold & Release is disabled but we still want the calendar to show the file.
   *
   * @param match - Pre-computed match from parseFilenameTokens() (threaded from processJob)
   * @param isPromoImmediate - When true, marks the entry as immediately released (promo strategy)
   *
   * WHY threaded match: previously parsed the source filename a fourth time here independently.
   */
  private async addToCalendarForConfirmation(
    profile: IShowProfile,
    outputPath: string,
    match: RegExpMatchArray | null,
    isPromoImmediate = false
  ): Promise<void> {
    try {
      const { ReleaseScheduler } = await import("./release-scheduler");

      // Use shared utility for consistent padded YYYY-MM-DD key
      const parsedAirdate = extractAirdate(match);

      // Add to release queue
      await ReleaseScheduler.addToQueue(
        profile.id,
        outputPath,
        parsedAirdate,
        new Date().toISOString(), // No release time — just processed
        {
          // WHY: Keep the calendar clean for "hourly rewrite" sources by replacing the
          // existing same-day entry instead of stacking many processed items.
          //
          // WHY promos too: a promo run again can pass this time while its
          // earlier copy is still waiting on the To Do page. That copy is now
          // out of date. Only with a known air date, because undated promos
          // cannot be told apart.
          replaceExisting:
            Boolean(profile.source.forceRedownload || profile.source.watchForChanges) ||
            (isPromoImmediate && parsedAirdate !== null),
          isPromo: isPromoImmediate,
        }
      );

      // WHY two different statuses: immediately released promos should show as "released"
      // in the calendar (they're already in the export folder). Regular processed files
      // show as "processed" since they went directly to export without scheduling.
      const targetStatus = isPromoImmediate ? "released" : "processed";
      const db = getConnection();
      db.prepare(`
        UPDATE release_queue
        SET status = ?
        WHERE file_path = ? AND status = 'pending'
      `).run(targetStatus, outputPath);

      console.log(`[Engine] Added to calendar: ${path.basename(outputPath)} (${targetStatus})`);
      // WHY parallel sink: ring buffer backs the Mission Control ticker without
      // replacing the existing console.log line used for process/debug logging.
      this.pushActivity({
        at: new Date().toISOString(),
        level: "info",
        category: "release",
        profileId: profile.id,
        profileName: profile.name,
        message: `Added to calendar: ${path.basename(outputPath)} (${targetStatus})`,
      });
    } catch (error) {
      console.error(`[Engine] Failed to add to calendar:`, error);
      // WHY parallel sink: ring buffer backs the Mission Control ticker without
      // replacing the existing console.error line used for process/debug logging.
      this.pushActivity({
        at: new Date().toISOString(),
        level: "error",
        category: "error",
        profileId: profile.id,
        profileName: profile.name,
        message: `Failed to add to calendar: ${error instanceof Error ? error.message : String(error)}`,
      });
      // Don't throw - this is optional tracking functionality
    }
  }

  /**
   * Calculate release time based on schedule and strategy.
   *
   * Strategies:
   * - before: Release N hours before the day-specific airtime
   * - custom: Release at the day-specific releaseTime (falls back to airtime)
   * - queue: Release at midnight after the previous episode's last air date
   *
   * @param parsedAirdate - Target date (ISO string or null for today)
   * @param daySchedule - Per-day schedule map from profile
   * @param releaseConfig - Release strategy configuration
   * @returns ISO datetime string for release
   */
  private calculateReleaseTime(
    parsedAirdate: string | null,
    daySchedule: Record<string, DayScheduleEntry>,
    releaseConfig: { strategy: string; hoursBefore?: number },
    frequency?: "daily" | "weekly" | "custom"
  ): string {
    const today = new Date();
    let releaseDate: Date;

    if (parsedAirdate) {
      // WHY we parse manually instead of `new Date(parsedAirdate)`:
      // The ECMAScript spec treats date-only ISO strings (YYYY-MM-DD) as UTC midnight.
      // In any non-UTC timezone that shifts the date backward.
      // Constructing via new Date(year, month, day) always uses LOCAL midnight.
      const [y, mo, d] = parsedAirdate.split("T")[0].split("-").map(Number);
      releaseDate = new Date(y, mo - 1, d);
    } else {
      releaseDate = today;
    }

    if (releaseConfig.strategy === "queue") {
      // Queue strategy: release after the previous episode's airtimes are done.
      // WHY frequency: "weekly" shows (same file on all selected days) need
      // block-aware scanning — without it, a Sunday-dated file in a Sat+Sun
      // show would find Saturday (same block) and release on Sunday midnight
      // instead of the Monday before the block.
      return calculateQueueReleaseDate(releaseDate, daySchedule, frequency).toISOString();
    }

    // Look up this day's schedule entry
    const dayOfWeek = releaseDate.getDay();
    const dayEntry = getDayEntry(daySchedule, dayOfWeek);
    const airtime = dayEntry?.airtime || "08:00";
    const [hours, minutes] = airtime.split(":").map(Number);

    if (releaseConfig.strategy === "before") {
      const hoursBefore = releaseConfig.hoursBefore || 12;
      releaseDate.setHours(hours, minutes, 0, 0);
      releaseDate.setHours(releaseDate.getHours() - hoursBefore);
    } else if (releaseConfig.strategy === "custom") {
      // Release at per-day releaseTime (falls back to airtime)
      const releaseTime = dayEntry?.releaseTime || airtime;
      const [rh, rm] = releaseTime.split(":").map(Number);
      releaseDate.setHours(rh, rm, 0, 0);
    } else {
      // Fallback: default to 12 hours before airtime
      releaseDate.setHours(hours, minutes, 0, 0);
      releaseDate.setHours(releaseDate.getHours() - 12);
    }

    return releaseDate.toISOString();
  }

  /**
   * Calculate promo release time: airdate's airtime minus N hours.
   *
   * WHY separate from calculateReleaseTime: promo "before_show" release uses
   * the show's schedule but with its own hoursBefore value from PromoConfig,
   * not the main release strategy. Reusing calculateReleaseTime would require
   * faking a release config, which is confusing.
   */
  /**
   * Smart promo release: immediate if airdate falls in the current week
   * (Monday-start), otherwise release at start-of-day (airdate − 6 days).
   *
   * WHY: Stations rotate promos on a 5-day weekly slot. If a user approves
   * next week's promos early, we must not overwrite this week's file sharing
   * the same slot. "airdate − 6 days @ 00:00" means the file drops the day
   * AFTER the same weekday in the current week has aired (e.g. next Tuesday's
   * promo releases on Wednesday of this week).
   */
  private calculateSmartPromoReleaseTime(parsedAirdate: string | null): string {
    const now = new Date();
    if (!parsedAirdate) return now.toISOString();

    const [y, mo, d] = parsedAirdate.split("T")[0].split("-").map(Number);
    if (!y || !mo || !d) return now.toISOString();
    const airDate = new Date(y, mo - 1, d);

    // Start of the Monday ending the current week (i.e. next Monday 00:00).
    // Sun=0,Mon=1..Sat=6 → days until next Monday: 1 if Sun else (8 - dow).
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dow = today.getDay();
    const daysToNextMonday = dow === 0 ? 1 : 8 - dow;
    const nextMonday = new Date(today);
    nextMonday.setDate(nextMonday.getDate() + daysToNextMonday);

    if (airDate < nextMonday) {
      return now.toISOString();
    }

    const releaseDate = new Date(airDate);
    releaseDate.setDate(releaseDate.getDate() - 6);
    releaseDate.setHours(0, 0, 0, 0);
    return releaseDate.toISOString();
  }

  private calculatePromoReleaseTime(
    parsedAirdate: string | null,
    daySchedule: Record<string, DayScheduleEntry>,
    hoursBefore: number
  ): string {
    const today = new Date();
    let releaseDate: Date;

    if (parsedAirdate) {
      const [y, mo, d] = parsedAirdate.split("T")[0].split("-").map(Number);
      releaseDate = new Date(y, mo - 1, d);
    } else {
      releaseDate = today;
    }

    // Look up this day's airtime from the schedule
    const dayOfWeek = releaseDate.getDay();
    const dayEntry = getDayEntry(daySchedule, dayOfWeek);
    const airtime = dayEntry?.airtime || "08:00";
    const [hours, minutes] = airtime.split(":").map(Number);

    // Release N hours before the show's airtime
    releaseDate.setHours(hours, minutes, 0, 0);
    releaseDate.setHours(releaseDate.getHours() - hoursBefore);

    return releaseDate.toISOString();
  }
}
