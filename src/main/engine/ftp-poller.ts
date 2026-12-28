/**
 * FtpPoller - Polls FTP/SFTP servers on a schedule.
 *
 * Features:
 * - Cron-based scheduling via node-schedule
 * - SFTP support via ssh2-sftp-client
 * - FTP support via basic-ftp
 * - Download history to prevent re-downloading
 * - Manual poll trigger support
 */
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import schedule, { type Job } from "node-schedule";
import SftpClient from "ssh2-sftp-client";
import { ftpService, type TransferHooks } from "../services/ftpService";
import { resolveFtpUser } from "../../shared/anonymousCredentials";
import type { IShowProfile } from "../../shared/types";
import { getConnection } from "../database/connection";
import { loadHistoryBatch } from "../database/repositories/historyRepo";
import { loadScheduledMainAirdates } from "../database/repositories/releaseQueueRepo";
import { extractFilenameDate } from "./fileTokenUtils";

export type FtpPollHandler = (profile: IShowProfile, files: DownloadedFile[]) => Promise<void>;

export interface RemoteFile {
  name: string;
  size: number;
  modifyTime: Date;
  isDirectory: boolean;
}

export interface DownloadedFile {
  localPath: string;
  remotePath: string;
  filename: string;
  /**
   * Remote modification time (ISO string) — the dedupe key the engine writes to
   * download_history once the job for this file exists.
   *
   * WHY the poller carries it instead of recording history itself: the engine's
   * callback only runs after the WHOLE poll finishes. History written here, at
   * download time, survived a mid-poll restart while the job did not, so dedupe
   * skipped the file forever. See ProfileEngine.recordFtpDownload().
   */
  remoteMtime: string;
  /**
   * True when the FTP poller already ran the scheduled-program dedupe check (release_queue
   * lookup) for this file and the file passed. ProfileEngine.handleFtpFiles() uses this
   * flag to skip the redundant second check.
   *
   * WHY: For FTP sources with smart strategy + schedule enabled, the poller pre-filters
   * the remote listing against the release_queue BEFORE downloading. A file that reaches
   * the engine callback has already passed that check; re-running it queries the same DB
   * state a second time with no benefit.
   */
  scheduledDedupePassed: boolean;
  /** True when this file was downloaded from the promo source directory */
  isPromoFile?: boolean;
}

/**
 * Extract a Date from a filename using the profile's filePattern regex.
 *
 * WHY delegate: The date extraction logic (regex matching, year expansion,
 * local-midnight Date construction) was duplicated here and in fileTokenUtils.
 * Now both the watcher and FTP poller use the same shared function.
 */
const tryExtractFilenameDate = (filename: string, filePattern: string): Date | null => {
  return extractFilenameDate(filename, filePattern);
};

/**
 * Heuristic date extraction for stations that use a filePattern without named groups.
 *
 * WHY: If `filePattern` does not contain `(?<year>...)` groups, we still need a reliable
 * way to determine "today+future". Many FTP servers update mtime on older files, which
 * otherwise causes huge backfills.
 */
const tryExtractFilenameDateHeuristic = (filename: string): Date | null => {
  const base = filename.replace(/\.[a-zA-Z0-9]+$/, "");

  // YYYYMMDD (most common)
  const yyyymmdd = base.match(/(?<!\d)(\d{4})(\d{2})(\d{2})(?!\d)/);
  if (yyyymmdd) {
    const [, year, month, day] = yyyymmdd;
    const d = new Date(Number(year), Number(month) - 1, Number(day));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // YYYY-MM-DD
  const yyyyDash = base.match(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/);
  if (yyyyDash) {
    const [, year, month, day] = yyyyDash;
    const d = new Date(Number(year), Number(month) - 1, Number(day));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // MM-DD-YY (assume 2000s)
  const mmddyy = base.match(/(?<!\d)(\d{2})-(\d{2})-(\d{2})(?!\d)/);
  if (mmddyy) {
    const [, month, day, yy] = mmddyy;
    const year = Number(`20${yy}`);
    const d = new Date(year, Number(month) - 1, Number(day));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  return null;
};

interface PollerState {
  job: Job;
  profile: IShowProfile;
  isPolling: boolean;
  lastPollTime: Date | null;
  lastError: string | null;
}

/** A transfer currently in flight, surfaced to Mission Control. */
export interface ActiveTransfer {
  filename: string;
  /** Cumulative bytes received. */
  bytes: number;
  /** Expected size from the directory listing, when known. */
  total?: number;
  /** epoch ms when the transfer was requested. */
  startedAt: number;
  /** True while queued behind another transfer on the same connection. */
  queued: boolean;
}

export class FtpPoller {
  private jobs = new Map<number, PollerState>();
  private _downloadDir: string | null = null;

  /**
   * Gets the download directory, creating it if needed.
   * Lazily initialized to ensure app.getPath is available.
   */
  private get downloadDir(): string {
    if (!this._downloadDir) {
      this._downloadDir = path.join(app.getPath("temp"), "bridge-downloads");

      // Ensure download directory exists
      if (!fs.existsSync(this._downloadDir)) {
        fs.mkdirSync(this._downloadDir, { recursive: true });
      }
    }
    return this._downloadDir;
  }

  constructor() {
    // Download directory is lazily initialized when first accessed
  }

  /**
   * Schedules polling for a profile with FTP/SFTP source.
   */
  scheduleProfile(profile: IShowProfile, onPoll: FtpPollHandler): void {
    // Only schedule FTP/SFTP sources
    if (profile.source.type === "folder") {
      return;
    }

    // Must have a schedule
    if (!profile.source.schedule) {
      console.warn(`[FtpPoller] No schedule configured for profile "${profile.name}"`);
      return;
    }

    // Cancel existing job if any
    this.cancelProfile(profile.id);

    // Create scheduled job
    const job = schedule.scheduleJob(profile.source.schedule, async () => {
      console.log(`[FtpPoller] Job triggered for "${profile.name}" at ${new Date().toISOString()}`);

      const state = this.jobs.get(profile.id);
      if (!state) {
        console.warn(`[FtpPoller] Job triggered but state not found for "${profile.name}"`);
        return;
      }

      if (state.isPolling) {
        console.log(`[FtpPoller] Skipping poll for "${profile.name}" - already polling`);
        return;
      }

      state.isPolling = true;
      state.lastPollTime = new Date();

      try {
        console.log(`[FtpPoller] Starting pollAndDownload for "${profile.name}"`);
        const files = await this.pollAndDownload(profile);
        if (files.length > 0) {
          await onPoll(profile, files);
        } else {
          console.log(`[FtpPoller] No new files found for "${profile.name}"`);
        }
        state.lastError = null;
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        console.error(`[FtpPoller] Error polling "${profile.name}":`, errorMsg);
        state.lastError = errorMsg;
      } finally {
        state.isPolling = false;
        console.log(`[FtpPoller] Finished poll for "${profile.name}"`);
      }
    });

    if (!job) {
      console.error(
        `[FtpPoller] Failed to schedule job for "${profile.name}" with schedule: ${profile.source.schedule}`
      );
      return;
    }

    const state: PollerState = {
      job,
      profile,
      isPolling: false,
      lastPollTime: null,
      lastError: null,
    };

    this.jobs.set(profile.id, state);
    console.log(`[FtpPoller] Scheduled "${profile.name}" with cron: "${profile.source.schedule}"`);
    const nextRun = job.nextInvocation();
    console.log(`[FtpPoller] Next invocation: ${nextRun ? nextRun.toISOString() : "Unknown"}`);
  }

  /**
   * Manually triggers a poll for a profile.
   */
  async triggerPoll(profileId: number, onPoll: FtpPollHandler): Promise<void> {
    const state = this.jobs.get(profileId);
    if (!state) {
      console.warn(`[FtpPoller] No poller found for profile ${profileId}`);
      return;
    }

    if (state.isPolling) {
      console.log(`[FtpPoller] Skipping manual poll for "${state.profile.name}" - already polling`);
      return;
    }

    state.isPolling = true;
    state.lastPollTime = new Date();

    try {
      const files = await this.pollAndDownload(state.profile);
      if (files.length > 0) {
        await onPoll(state.profile, files);
      }
      state.lastError = null;
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      console.error(`[FtpPoller] Error polling "${state.profile.name}":`, errorMsg);
      state.lastError = errorMsg;
      throw err;
    } finally {
      state.isPolling = false;
    }
  }

  /**
   * Polls the remote server and downloads new files.
   *
   * Optimisation notes (all applied before the per-file loop):
   *   1. Scheduled-airdate dedupe  – one batch SELECT loads all queued airdates for this
   *      profile into a Set; per-file checks become O(1) instead of per-file SQL queries.
   *   2. Download-history dedupe   – loadHistoryBatch() loads the entire history for this
   *      profile into two Sets (by filename+mtime and by filename-only); per-file checks
   *      are O(1) instead of per-file SQL queries.
   *   3. scheduledDedupePassed flag – files that make it past the airdate Set check carry
   *      this flag so ProfileEngine.handleFtpFiles() can skip its redundant second check
   *      against the same release_queue data.
   */
  private async pollAndDownload(profile: IShowProfile): Promise<DownloadedFile[]> {
    const downloadedFiles: DownloadedFile[] = [];
    const source = profile.source;

    // WHY: Some profiles are "news feed" style: connect, download matches, overwrite local copies, disconnect.
    // In that mode we intentionally avoid filtering/dedupe behavior that is designed for scheduled shows.
    const useSmartStrategy = Boolean(source.useDownloadStrategy);

    // Parse the URL to get host and path
    const urlParts = this.parseUrl(source.path);
    if (!urlParts) {
      throw new Error(`Invalid ${source.type.toUpperCase()} URL: ${source.path}`);
    }

    // List remote files
    const remoteFiles = await this.listRemoteFiles(profile);

    // Filter files by pattern
    const filePattern = new RegExp(source.filePattern);
    let matchingFiles = remoteFiles.filter((f) => !f.isDirectory && filePattern.test(f.name));

    // Determine effective strategy.
    // WHY: Keep backwards compatibility with the original `downloadAllHistorical` toggle.
    // NOTE: When Smart Strategy is disabled, we intentionally behave like "all_matching".
    const strategy = !useSmartStrategy
      ? "all_matching"
      : source.downloadAllHistorical
        ? "all_matching"
        : (source.downloadStrategy ?? "today_and_future");

    // Filter by filename date (preferred), falling back to modifyTime.
    // NOTE: This is applied for strategies that want a date window.
    if (
      useSmartStrategy &&
      (strategy === "today_and_future" ||
        strategy === "newest_only" ||
        strategy === "not_yet_downloaded")
    ) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const beforeFilter = matchingFiles.length;
      matchingFiles = matchingFiles.filter((f) => {
        const filenameDate =
          tryExtractFilenameDate(f.name, source.filePattern) ??
          tryExtractFilenameDateHeuristic(f.name);

        // If we can extract a filename date, enforce today+future.
        // Both filenameDate and today are local midnight — direct comparison works.
        if (filenameDate) {
          return filenameDate.getTime() >= today.getTime();
        }

        // Fallback: use remote mtime (best-effort) when no tokens exist.
        return f.modifyTime >= today;
      });

      if (beforeFilter !== matchingFiles.length) {
        console.log(
          `[FtpPoller] Filtered ${beforeFilter - matchingFiles.length} files using strategy="${strategy}" (today+future)`
        );
      }
    }

    // newest_only: keep only the newest candidate (by modifyTime).
    // WHY: Some stations always overwrite/upload a single "current" program and want only the latest.
    if (useSmartStrategy && strategy === "newest_only" && matchingFiles.length > 1) {
      matchingFiles.sort((a, b) => b.modifyTime.getTime() - a.modifyTime.getTime());
      matchingFiles = [matchingFiles[0]];
      console.log(`[FtpPoller] newest_only selected: ${matchingFiles[0]?.name}`);
    }

    // ── Batch pre-load 1: scheduled-airdate dedupe ────────────────────────────────────────
    // WHY: Previously we ran one release_queue SELECT per file inside the loop. For a
    // server with 30 matching files that triggers 30 queries before a single download.
    // Loading all queued airdates for this profile once converts per-file checks to O(1).
    //
    // scheduledAirdates is null when the check does not apply (news mode, rewrite, etc.).
    // In that case the per-file block is skipped entirely (same logic as before).
    const shouldDedupeBySchedule =
      useSmartStrategy &&
      Boolean(profile.schedule?.enabled) &&
      !(profile.source.forceRedownload || profile.source.watchForChanges);

    let scheduledAirdates: Set<string> | null = null;

    if (shouldDedupeBySchedule) {
      try {
        // Only MAIN-show airdates count here (is_promo = 0). A promo queued for
        // the same airdate must NOT suppress downloading the main show — see
        // loadScheduledMainAirdates() for the full rationale.
        scheduledAirdates = loadScheduledMainAirdates(getConnection(), profile.id);
        console.log(
          `[FtpPoller] Loaded ${scheduledAirdates.size} scheduled airdate(s) for "${profile.name}" (batch)`
        );
      } catch (error) {
        // WHY: Dedupe must not block downloads on a DB hiccup. Fall back to null (no dedupe).
        console.warn("[FtpPoller] Failed to batch-load release_queue airdates:", error);
        scheduledAirdates = null;
      }
    }

    // ── Batch pre-load 2: download-history dedupe ─────────────────────────────────────────
    // WHY: Same rationale as above — load once, check O(1) per file.
    // Only loaded when history checks are actually needed (smart strategy, not force-redownload).
    const shouldDedupeByHistory =
      useSmartStrategy && !(profile.source.forceRedownload || profile.source.watchForChanges);
    const historyBatch = shouldDedupeByHistory ? loadHistoryBatch(profile.id) : null;

    // ── Per-file download loop ────────────────────────────────────────────────────────────
    for (const remoteFile of matchingFiles) {
      const remoteMtime = remoteFile.modifyTime.toISOString();

      // Check scheduled-airdate dedupe (O(1) Set lookup, batch loaded above).
      // WHY: For scheduled shows we want at most one program per profile/day. Files that
      // match an already-queued airdate are skipped before download to save bandwidth.
      // If `scheduledAirdates` is null, this profile doesn't need schedule-based dedupe.
      let thisFileDedupedBySchedule = false;
      if (scheduledAirdates !== null) {
        const filenameDate = tryExtractFilenameDate(remoteFile.name, source.filePattern);
        if (filenameDate) {
          const airdate = filenameDate.toISOString().split("T")[0];
          if (scheduledAirdates.has(airdate)) {
            console.log(
              `[FtpPoller] Skipping ${remoteFile.name} - scheduled airdate ${airdate} already queued for "${profile.name}"`
            );
            continue;
          }
          // File passed the schedule dedupe check — mark it so the engine won't re-check.
          thisFileDedupedBySchedule = true;
        }
      }

      // Check download-history dedupe (O(1) Set lookup, batch loaded above).
      // WHY: Users want distinct behaviors:
      // - not_yet_downloaded: never re-download same filename
      // - default: skip same filename+mtime (idempotent)
      // - forceRedownload/watchForChanges: always download (historyBatch is null)
      if (historyBatch !== null) {
        if (strategy === "not_yet_downloaded") {
          if (historyBatch.byFilename.has(remoteFile.name)) {
            console.log(`[FtpPoller] Skipping ${remoteFile.name} - already downloaded before`);
            continue;
          }
        } else {
          if (historyBatch.byFilenameAndMtime.has(`${remoteFile.name}\0${remoteMtime}`)) {
            console.log(`[FtpPoller] Skipping ${remoteFile.name} - already downloaded`);
            continue;
          }
        }
      }

      // Download the file
      const localPath = path.join(this.downloadDir, remoteFile.name);

      try {
        // Publish transfer state so Mission Control can show movement. Cleared
        // in the finally below — a failed transfer must not leave the profile
        // stuck on "Downloading".
        this.transfers.set(profile.id, {
          filename: remoteFile.name,
          bytes: 0,
          total: remoteFile.size,
          startedAt: Date.now(),
          queued: false,
        });
        await this.downloadFile(profile, remoteFile.name, localPath);

        // WHY no recordDownload() here: download_history is written by the engine
        // once the job exists (ProfileEngine.recordFtpDownload). Recording at
        // download time left a history row with no job if the app restarted
        // before the poll finished, and dedupe then skipped the file forever.
        downloadedFiles.push({
          localPath,
          remotePath: `${urlParts.path}/${remoteFile.name}`,
          filename: remoteFile.name,
          remoteMtime,
          // WHY: If shouldDedupeBySchedule was active and the file had a parseable date,
          // the engine's handleFtpFiles() can skip its redundant second release_queue check.
          scheduledDedupePassed: thisFileDedupedBySchedule,
        });

        console.log(`[FtpPoller] Downloaded: ${remoteFile.name} for "${profile.name}"`);
      } catch (err) {
        console.error(`[FtpPoller] Failed to download ${remoteFile.name}:`, err);
      } finally {
        this.transfers.delete(profile.id);
      }
    }

    // ── Promo download pass (best-effort) ────────────────────────────────────────────────
    // WHY: Promo files live in a separate remote directory but share the same server
    // credentials. We attempt this after all main files are processed so that a promo
    // failure never blocks the main show from being delivered.
    const promoFiles = await this.pollPromoFiles(profile);
    downloadedFiles.push(...promoFiles);

    return downloadedFiles;
  }

  /**
   * Downloads promo files from the profile's configured promo remote directory.
   *
   * Key differences from the main download pass:
   *  - Uses `promo.remotePath` / `promo.filePattern` instead of `source.path` / `source.filePattern`
   *  - History is keyed by sourceType="promo" so main and promo records never collide
   *  - Skips scheduled-airdate dedupe — both main AND promo for the same airdate are wanted
   *  - Tags every result with `isPromoFile: true`
   *  - Entire method is wrapped in try/catch; failures return [] and never throw
   *
   * @param profile - The show profile whose promo config should be polled
   * @returns Array of downloaded promo files, or [] on any failure
   */
  private async pollPromoFiles(profile: IShowProfile): Promise<DownloadedFile[]> {
    const { promo, source } = profile;

    // Guard: skip if promo is not configured or enabled.
    // WHY we log the specific missing field: the guard was previously silent, which made
    // it very hard to diagnose why "Run Now" wasn't downloading promo files — the issue
    // turned out to be a stale-closure race in the renderer that left remotePath undefined.
    if (!promo?.enabled) {
      return [];
    }
    if (!promo.remotePath || !promo.filePattern) {
      console.log(
        `[FtpPoller/Promo] Skipping promo pass for "${profile.name}" — missing config:`,
        `remotePath=${promo.remotePath ?? "(undefined)"}, filePattern=${promo.filePattern ?? "(undefined)"}`
      );
      return [];
    }

    try {
      console.log(`[FtpPoller/Promo] Starting promo download pass for "${profile.name}"`);

      // Parse the main source URL to extract host/port/credentials.
      // WHY: Promo files live on the same server — we reuse the connection details
      // from the main source rather than requiring a separate URL field.
      const urlParts = this.parseUrl(source.path);
      if (!urlParts) {
        console.warn(`[FtpPoller/Promo] Cannot parse source URL for promo pass: ${source.path}`);
        return [];
      }

      // Override the path to point at the promo directory instead of the main show directory.
      const promoUrlParts = { ...urlParts, path: promo.remotePath };

      // List the promo remote directory using the same protocol as the main source.
      let remoteFiles: RemoteFile[];
      if (source.type === "sftp") {
        remoteFiles = await this.listSftpFiles(promoUrlParts, source.credentials);
      } else if (source.type === "ftp") {
        remoteFiles = await this.listFtpFiles(promoUrlParts, source.credentials, {
          secure: source.secure,
          rejectUnauthorized: source.rejectUnauthorized,
        });
      } else {
        // Folder sources don't have remote promo directories to poll
        return [];
      }

      // Filter by the promo filePattern
      const filePattern = new RegExp(promo.filePattern);
      let matchingFiles = remoteFiles.filter((f) => !f.isDirectory && filePattern.test(f.name));

      console.log(
        `[FtpPoller/Promo] ${matchingFiles.length} file(s) match pattern for "${profile.name}"`
      );

      // ── Date-window filtering (mirrors main pass logic) ───────────────────────────────
      // WHY: Apply today+future filtering when smart strategy is active so stale promo
      // files from previous weeks are not re-downloaded on every poll.
      const useSmartStrategy = Boolean(source.useDownloadStrategy);
      if (useSmartStrategy && !source.downloadAllHistorical) {
        const strategy = source.downloadStrategy ?? "today_and_future";
        if (
          strategy === "today_and_future" ||
          strategy === "newest_only" ||
          strategy === "not_yet_downloaded"
        ) {
          const today = new Date();
          today.setHours(0, 0, 0, 0);

          const beforeFilter = matchingFiles.length;
          matchingFiles = matchingFiles.filter((f) => {
            const filenameDate =
              tryExtractFilenameDate(f.name, promo.filePattern!) ??
              tryExtractFilenameDateHeuristic(f.name);

            if (filenameDate) {
              return filenameDate.getTime() >= today.getTime();
            }

            // Fallback: use remote mtime when no date tokens can be extracted
            return f.modifyTime >= today;
          });

          if (beforeFilter !== matchingFiles.length) {
            console.log(
              `[FtpPoller/Promo] Filtered ${beforeFilter - matchingFiles.length} file(s) using today+future window`
            );
          }
        }
      }

      // ── Download-history dedupe ───────────────────────────────────────────────────────
      // WHY: Use sourceType="promo" so the promo history is tracked separately from main.
      // This prevents a promo file from being suppressed because a main file shares
      // the same filename, and vice versa.
      const shouldDedupeByHistory =
        useSmartStrategy && !(source.forceRedownload || source.watchForChanges);
      const historyBatch = shouldDedupeByHistory ? loadHistoryBatch(profile.id, "promo") : null;

      // NOTE: Scheduled-airdate dedupe is intentionally OMITTED here.
      // WHY: We want both the main show file AND the promo for the same airdate.
      // Applying schedule-based dedupe here would suppress promos whenever a main
      // file already queued for that date.

      const downloadedPromos: DownloadedFile[] = [];

      for (const remoteFile of matchingFiles) {
        const remoteMtime = remoteFile.modifyTime.toISOString();

        // Check download-history dedupe (O(1) Set lookup)
        if (historyBatch !== null) {
          const strategy = source.downloadStrategy ?? "today_and_future";
          if (strategy === "not_yet_downloaded") {
            if (historyBatch.byFilename.has(remoteFile.name)) {
              console.log(
                `[FtpPoller/Promo] Skipping ${remoteFile.name} - already downloaded before`
              );
              continue;
            }
          } else {
            if (historyBatch.byFilenameAndMtime.has(`${remoteFile.name}\0${remoteMtime}`)) {
              console.log(`[FtpPoller/Promo] Skipping ${remoteFile.name} - already downloaded`);
              continue;
            }
          }
        }

        // Build local destination path in the shared temp download dir
        const localPath = path.join(this.downloadDir, remoteFile.name);

        // Build the full remote path using posix.join so double-slashes are normalised.
        // WHY: promo.remotePath is a directory string (not a full URL), so we join the
        // filename against it directly rather than using urlParts.path (which points
        // at the main show directory).
        const remotePath = path.posix.join(promo.remotePath, remoteFile.name);

        try {
          if (source.type === "sftp") {
            await this.downloadSftpFile(urlParts, source.credentials, remotePath, localPath);
          } else {
            await this.downloadFtpFile(urlParts, source.credentials, remotePath, localPath, {
              secure: source.secure,
              rejectUnauthorized: source.rejectUnauthorized,
            });
          }

          // WHY no recordDownload() here: the engine records history (as
          // sourceType="promo") once the promo's job exists — see the matching
          // comment in the main download pass above.
          downloadedPromos.push({
            localPath,
            remotePath,
            filename: remoteFile.name,
            remoteMtime,
            // Promo files are never subject to scheduled-airdate dedupe, so this is
            // always false — the engine's handleFtpFiles() will skip the dedupe check
            // when isPromoFile is true anyway.
            scheduledDedupePassed: false,
            isPromoFile: true,
          });

          console.log(`[FtpPoller/Promo] Downloaded: ${remoteFile.name} for "${profile.name}"`);
        } catch (fileErr) {
          // Per-file failure: log and continue — don't let one bad file stop the rest
          console.error(`[FtpPoller/Promo] Failed to download ${remoteFile.name}:`, fileErr);
        }
      }

      console.log(
        `[FtpPoller/Promo] Promo pass complete: ${downloadedPromos.length} file(s) downloaded for "${profile.name}"`
      );
      return downloadedPromos;
    } catch (err) {
      // Promo pass is best-effort — any top-level error is logged but never rethrown.
      // WHY: A misconfigured promo directory or transient network issue must not prevent
      // the main show files (already downloaded) from being processed by the engine.
      console.error(`[FtpPoller/Promo] Promo download pass failed for "${profile.name}":`, err);
      return [];
    }
  }

  /**
   * Lists files on the remote server using SFTP or FTP.
   */
  private async listRemoteFiles(profile: IShowProfile): Promise<RemoteFile[]> {
    const source = profile.source;
    const urlParts = this.parseUrl(source.path);

    if (!urlParts) {
      throw new Error(`Invalid URL: ${source.path}`);
    }

    if (source.type === "sftp") {
      return this.listSftpFiles(urlParts, source.credentials);
    } else if (source.type === "ftp") {
      return this.listFtpFiles(urlParts, source.credentials, {
        secure: source.secure,
        rejectUnauthorized: source.rejectUnauthorized,
      });
    }

    return [];
  }

  /**
   * Lists files on an SFTP server.
   */
  private async listSftpFiles(
    urlParts: { host: string; port: number; path: string },
    credentials?: { user: string; pass: string }
  ): Promise<RemoteFile[]> {
    const sftp = new SftpClient();

    try {
      console.log(`[FtpPoller] Connecting to SFTP: ${urlParts.host}:${urlParts.port}`);

      await sftp.connect({
        host: urlParts.host,
        port: urlParts.port,
        username: resolveFtpUser(credentials?.user),
        password: credentials?.pass || "",
      });

      const listing = await sftp.list(urlParts.path);

      return listing.map((item) => ({
        name: item.name,
        size: item.size,
        modifyTime: new Date(item.modifyTime),
        isDirectory: item.type === "d",
      }));
    } finally {
      await sftp.end();
    }
  }

  /**
   * Lists files on an FTP server using ftpService.
   */
  private async listFtpFiles(
    urlParts: { host: string; port: number; path: string },
    credentials?: { user: string; pass: string },
    secureOptions?: { secure?: boolean | "implicit"; rejectUnauthorized?: boolean }
  ): Promise<RemoteFile[]> {
    console.log(
      `[FtpPoller] Connecting to FTP: ${urlParts.host}:${urlParts.port} (secure: ${secureOptions?.secure})`
    );

    try {
      const config = {
        type: "ftp" as const,
        host: urlParts.host,
        port: urlParts.port,
        username: resolveFtpUser(credentials?.user),
        password: credentials?.pass || "",
        secure: secureOptions?.secure,
        rejectUnauthorized: secureOptions?.rejectUnauthorized,
      };

      const result = await ftpService.listDirectory(config, urlParts.path);

      if (!result.success) {
        throw new Error(result.error || "Failed to list directory");
      }

      return result.files.map((item: any) => ({
        name: item.name,
        size: item.size,
        modifyTime: new Date(item.modifyTime),
        isDirectory: item.isDirectory,
      }));
    } catch (error) {
      console.error(
        `[FtpPoller] FTP connection failed for ${urlParts.host}:${urlParts.port}:`,
        error
      );
      throw error;
    }
  }

  /**
   * Downloads a file from the remote server using SFTP or FTP.
   */
  private async downloadFile(
    profile: IShowProfile,
    remoteFilename: string,
    localPath: string
  ): Promise<void> {
    // Feed the per-profile transfer record. Both hooks are no-ops if the entry
    // was already cleared (failed poll, engine stop) — never resurrect it.
    const hooks = {
      onProgress: (bytes: number) => {
        const t = this.transfers.get(profile.id);
        if (t) {
          t.bytes = bytes;
          t.queued = false;
        }
      },
      onQueued: () => {
        const t = this.transfers.get(profile.id);
        if (t) t.queued = true;
      },
    };
    const source = profile.source;
    const urlParts = this.parseUrl(source.path);

    if (!urlParts) {
      throw new Error(`Invalid URL: ${source.path}`);
    }

    const remotePath = path.posix.join(urlParts.path, remoteFilename);

    if (source.type === "sftp") {
      await this.downloadSftpFile(urlParts, source.credentials, remotePath, localPath, hooks);
    } else if (source.type === "ftp") {
      await this.downloadFtpFile(
        urlParts,
        source.credentials,
        remotePath,
        localPath,
        {
          secure: source.secure,
          rejectUnauthorized: source.rejectUnauthorized,
        },
        hooks
      );
    }
  }

  /**
   * Downloads a file from an SFTP server.
   */
  private async downloadSftpFile(
    urlParts: { host: string; port: number; path: string },
    credentials: { user: string; pass: string } | undefined,
    remotePath: string,
    localPath: string,
    hooks: TransferHooks = {}
  ): Promise<void> {
    const sftp = new SftpClient();

    try {
      console.log(`[FtpPoller] SFTP downloading: ${remotePath} → ${localPath}`);

      await sftp.connect({
        host: urlParts.host,
        port: urlParts.port,
        username: resolveFtpUser(credentials?.user),
        password: credentials?.pass || "",
      });

      // NOTE: this path builds its OWN client rather than going through
      // sftpService, so it is never pooled and never contends for a shared
      // connection — the collision that hit FTP cannot occur here. Progress
      // still has to be reported for Mission Control.
      await sftp.fastGet(
        remotePath,
        localPath,
        hooks.onProgress
          ? { step: (transferred: number) => hooks.onProgress?.(transferred) }
          : undefined
      );
    } finally {
      await sftp.end();
    }
  }

  /**
   * Downloads a file from an FTP server using ftpService.
   */
  private async downloadFtpFile(
    urlParts: { host: string; port: number; path: string },
    credentials: { user: string; pass: string } | undefined,
    remotePath: string,
    localPath: string,
    secureOptions?: { secure?: boolean | "implicit"; rejectUnauthorized?: boolean },
    hooks: TransferHooks = {}
  ): Promise<void> {
    console.log(`[FtpPoller] FTP downloading: ${remotePath} → ${localPath}`);

    try {
      const config = {
        type: "ftp" as const,
        host: urlParts.host,
        port: urlParts.port,
        username: resolveFtpUser(credentials?.user),
        password: credentials?.pass || "",
        secure: secureOptions?.secure,
        rejectUnauthorized: secureOptions?.rejectUnauthorized,
      };

      const result = await ftpService.downloadFile(config, remotePath, localPath, hooks);

      if (!result.success) {
        throw new Error(result.error || "Failed to download file");
      }
    } catch (error) {
      console.error(`[FtpPoller] FTP download failed for ${remotePath}:`, error);
      throw error;
    }
  }

  /**
   * Parses an FTP/SFTP URL.
   */
  private parseUrl(url: string): { host: string; port: number; path: string } | null {
    try {
      // Handle URLs like sftp://host/path or ftp://host/path
      const match = url.match(/^(sftp|ftp):\/\/([^\/]+)(\/.*)?$/i);
      if (!match) return null;

      const protocol = match[1].toLowerCase();
      const hostPart = match[2];
      const pathPart = match[3] || "/";

      // Extract port if specified
      const [host, portStr] = hostPart.split(":");
      const defaultPort = protocol === "sftp" ? 22 : 21;
      const port = portStr ? parseInt(portStr, 10) : defaultPort;

      return { host, port, path: pathPart };
    } catch {
      return null;
    }
  }

  /**
   * Cancels polling for a specific profile.
   */
  cancelProfile(profileId: number): void {
    const state = this.jobs.get(profileId);
    if (!state) {
      return;
    }

    state.job.cancel();
    this.jobs.delete(profileId);
    console.log(`[FtpPoller] Cancelled polling for profile ${profileId}`);
  }

  /**
   * Cancels all polling jobs.
   */
  cancelAll(): void {
    for (const [profileId, state] of this.jobs) {
      state.job.cancel();
    }
    this.jobs.clear();
    console.log("[FtpPoller] All polling jobs cancelled");
  }

  /**
   * Returns the number of active pollers.
   */
  getActiveCount(): number {
    return this.jobs.size;
  }

  /**
   * Returns the number of pollers that are currently polling.
   * WHY: The UI should be able to show "Downloading" separately from "Processing".
   */
  getPollingCount(): number {
    return Array.from(this.jobs.values()).filter((s) => s.isPolling).length;
  }

  /**
   * Returns true if a poll for this specific profile is currently in flight.
   * Used by Mission Control's per-profile activity grid.
   */
  /**
   * In-flight transfer per profile, for Mission Control.
   *
   * WHY tracked here rather than in the services: the services are keyed by
   * connection, but the UI asks per profile. The poller is the only layer that
   * knows both. Cleared in a finally so a failed transfer cannot leave a
   * profile displaying "Downloading" forever.
   */
  private transfers = new Map<number, ActiveTransfer>();

  /** The in-flight transfer for a profile, if any. */
  getTransfer(profileId: number): ActiveTransfer | undefined {
    return this.transfers.get(profileId);
  }

  isPollingNow(profileId: number): boolean {
    const state = this.jobs.get(profileId);
    return !!state?.isPolling;
  }

  /**
   * Returns the next scheduled poll time for this profile in epoch ms,
   * or undefined if no poll is scheduled. Read from node-schedule's job.
   */
  getNextPollAt(profileId: number): number | undefined {
    const state = this.jobs.get(profileId);
    const next = state?.job?.nextInvocation();
    return next ? next.getTime() : undefined;
  }

  /**
   * Gets the status of all pollers.
   */
  getStatus(): Array<{
    profileId: number;
    profileName: string;
    isPolling: boolean;
    lastPollTime: string | null;
    lastError: string | null;
  }> {
    return Array.from(this.jobs.entries()).map(([profileId, state]) => ({
      profileId,
      profileName: state.profile.name,
      isPolling: state.isPolling,
      lastPollTime: state.lastPollTime?.toISOString() || null,
      lastError: state.lastError,
    }));
  }
}
