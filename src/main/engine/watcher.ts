/**
 * WatcherManager - Manages chokidar file watchers for local/network folders.
 *
 * Features:
 * - awaitWriteFinish: Waits for files to finish copying before processing
 * - File pattern matching: Only processes files matching the profile's regex
 * - Startup sweep: Optionally processes existing files on startup
 * - Error recovery: Handles watch errors gracefully
 */
import fs from "node:fs";
import path from "node:path";
import chokidar, { type FSWatcher } from "chokidar";
import type { IShowProfile } from "../../shared/types";
import { extractFilenameDate, extractAirdate, parseFilenameTokens } from "./fileTokenUtils";
import { getConnection } from "../database/connection";

export type FileDetectedHandler = (filePath: string, profile: IShowProfile) => void;

interface WatcherOptions {
  /** Process existing files on startup (default: true) */
  processExisting?: boolean;
  /** Stability threshold in ms before considering file complete (default: 2000) */
  stabilityThreshold?: number;
  /** Poll interval in ms for checking file stability (default: 250) */
  pollInterval?: number;
}

/**
 * How far below a watch folder chokidar looks: 0 means the folder itself and
 * nothing inside its subfolders.
 *
 * WHY 0: this was 1 with the comment "only watch immediate directory", but 1
 * includes one level of subfolders. A watch folder's subfolders are where
 * people set files aside ("Tagged Promos", "Unsorted"). A hand-tagged promo
 * kept in such a folder under the show's usual filename was picked up as a new
 * promo, tagged a second time and queued; and because history keeps one entry
 * per filename, the two copies took turns looking new at every restart. The
 * manual scan has always read the folder itself only, so this also makes the
 * live watcher agree with it.
 */
const WATCH_DEPTH = 0;

/**
 * True when a file sits directly in the watched folder rather than in a folder
 * inside it.
 *
 * WHY as well as WATCH_DEPTH: the depth setting is an instruction to a
 * library. This check states the rule in our own code, so a file from a
 * subfolder can never reach processing even if the library's behaviour or the
 * option changes.
 *
 * @param folder   - The folder being watched
 * @param filePath - Full path of the file that was reported
 */
export function isDirectlyInFolder(folder: string, filePath: string): boolean {
  if (!folder || !filePath) return false;
  const relative = path.relative(path.resolve(folder), path.resolve(filePath));
  // "" is the folder itself, ".." is outside it, a separator means a subfolder,
  // and an absolute result means a different drive or share.
  return (
    relative !== "" &&
    !relative.startsWith("..") &&
    !path.isAbsolute(relative) &&
    !/[\\/]/.test(relative)
  );
}

/**
 * Checks whether a file should be skipped because it was already processed.
 *
 * WHY export: Testable in isolation without needing chokidar/filesystem.
 *
 * @param filename - Basename of the file
 * @param mtime    - Modification time as string (seconds since epoch)
 * @param skipSet  - Set of "filename\0mtime" strings from download_history
 */
export function shouldSkipByHistory(
  filename: string,
  mtime: string,
  skipSet: Set<string>
): boolean {
  return skipSet.has(`${filename}\0${mtime}`);
}

/**
 * Checks whether a file should be skipped based on date filtering.
 *
 * WHY: Folder sources can accumulate files from many days. When dateFilter
 * is "today_future", we only want to process files dated today or later.
 *
 * @param filename   - Basename of the file
 * @param pattern    - Regex string with date capture groups
 * @param dateFilter - "today_future" or "all"
 */
export function shouldSkipByDateFilter(
  filename: string,
  pattern: string,
  dateFilter: "today_future" | "all" | undefined
): boolean {
  // WHY default to "today_future": the UI shows this toggle as ON by default
  // (via ?? "today_future"), so undefined must behave the same as "today_future".
  if (dateFilter === "all") return false;

  const fileDate = extractFilenameDate(filename, pattern);
  // Cannot determine date → don't skip (safe fallback)
  if (!fileDate) return false;

  const todayMidnight = new Date();
  todayMidnight.setHours(0, 0, 0, 0);

  return fileDate.getTime() < todayMidnight.getTime();
}

/**
 * Checks whether re-processing should be blocked because a release is
 * imminent for this file's airdate.
 *
 * WHY: In Continuously Updated mode, a last-second file overwrite could
 * disrupt a live broadcast. The safety cutoff prevents re-processing
 * within N minutes of the scheduled release.
 *
 * @param filename - Basename of the changed file
 * @param profile  - Full profile (for pattern, cutoff settings, and ID)
 * @param dbOverride - Optional DB override for testing
 */
export function shouldSkipBySafetyCutoff(
  filename: string,
  profile: IShowProfile,
  dbOverride?: any
): boolean {
  const cutoffMinutes = profile.source.safetyCutoffMinutes ?? 5;

  // Extract airdate from filename
  const match = parseFilenameTokens(filename, profile.source.filePattern);
  const airdate = extractAirdate(match);
  if (!airdate) return false; // Cannot determine airdate → don't block

  try {
    const db = dbOverride ?? getConnection();
    const row = db
      .prepare(
        `SELECT release_time FROM release_queue
         WHERE profile_id = ?
           AND parsed_airdate = ?
           AND status NOT IN ('error', 'cancelled', 'released', 'confirmed')
         ORDER BY release_time ASC
         LIMIT 1`
      )
      .get(profile.id, airdate) as { release_time: string } | undefined;

    if (!row) return false; // No pending release → don't block

    const releaseTime = new Date(row.release_time);
    const cutoffTime = new Date(releaseTime.getTime() - cutoffMinutes * 60_000);
    const now = new Date();

    if (now >= cutoffTime) {
      console.warn(
        `[Watcher] Safety cutoff: release for ${airdate} is at ${releaseTime.toISOString()}, ` +
          `cutoff window is ${cutoffMinutes}min — blocking re-process of ${filename}`
      );
      return true;
    }

    return false;
  } catch (err) {
    // DB error → don't block (safe fallback)
    console.warn("[Watcher] Safety cutoff check failed:", err);
    return false;
  }
}

/**
 * Copies a source file to a staging directory, optionally deleting the
 * source after a verified copy ("move" mode).
 *
 * WHY copy-then-delete (not fs.rename): rename fails across filesystem
 * boundaries (e.g. network share → local). Copy + verify + delete is
 * universally safe.
 *
 * WHY stagingDir as parameter (not importing ReleaseScheduler): the watcher
 * is a filesystem concern and should not depend on the release pipeline.
 * The engine passes the staging directory when starting the watcher.
 *
 * @param sourcePath   - Full path to the source file in the watch folder
 * @param stagingDir   - Directory to copy the file into
 * @param fileHandling - "copy" or "move"
 * @returns Full path to the file in the staging directory, or null on failure
 */
export function copyFileToHolding(
  sourcePath: string,
  stagingDir: string,
  fileHandling: "copy" | "move" = "copy"
): string | null {
  // Ensure staging directory exists
  if (!fs.existsSync(stagingDir)) {
    fs.mkdirSync(stagingDir, { recursive: true });
  }

  const filename = path.basename(sourcePath);
  const destPath = path.join(stagingDir, filename);

  try {
    fs.copyFileSync(sourcePath, destPath);

    // Verify copy: compare file sizes
    const sourceSize = fs.statSync(sourcePath).size;
    const destSize = fs.statSync(destPath).size;

    if (sourceSize !== destSize) {
      console.error(
        `[Watcher] Copy verification failed for ${filename}: ` +
          `source=${sourceSize} dest=${destSize}`
      );
      // Clean up the bad copy
      try { fs.unlinkSync(destPath); } catch { /* best effort */ }
      return null;
    }

    // Move mode: delete source after verified copy
    if (fileHandling === "move") {
      try {
        fs.unlinkSync(sourcePath);
        console.log(`[Watcher] Moved ${filename} to holding (source deleted)`);
      } catch (err) {
        // File locked or permission denied — log warning, proceed anyway.
        // The file is already in holding; skip-set prevents re-processing.
        console.warn(
          `[Watcher] Could not delete source after move for ${filename}:`,
          err
        );
      }
    }

    return destPath;
  } catch (err) {
    console.error(`[Watcher] Failed to copy ${filename} to holding:`, err);
    return null;
  }
}

interface WatcherState {
  watcher: FSWatcher;
  profile: IShowProfile;
  fileRegex: RegExp;
  isReady: boolean;
  skipSet?: Set<string>;
  stagingDir?: string;
  /**
   * Optional secondary watcher for a local promo folder.
   * WHY a second watcher: promos can live in a different directory than the
   * main show files and follow their own filename pattern. Rather than overloading
   * the main watcher, we keep them cleanly separated so each has its own regex,
   * callback, and skip-set behavior.
   */
  promoWatcher?: FSWatcher;
  promoRegex?: RegExp;
  promoSkipSet?: Set<string>;
  /**
   * Stored init args for auto-recovery on watcher crash.
   * WHY: Windows errno -4094 (UNKNOWN) kills the watcher handle on network
   * drives, VPN drops, or when the OS runs out of change notification handles.
   * Storing the args lets us re-create the watcher without the engine knowing.
   */
  initArgs?: {
    onFileDetected: FileDetectedHandler;
    options: Required<WatcherOptions>;
    onPromoDetected?: FileDetectedHandler;
  };
  /** Number of times this watcher has been auto-restarted (capped to prevent loops) */
  restartCount?: number;
}

/**
 * Max number of automatic restarts before giving up.
 * WHY cap it: if the underlying path is permanently gone (drive unmapped,
 * share deleted), retrying forever wastes log space and CPU.
 */
const MAX_AUTO_RESTARTS = 3;

/**
 * Delay (ms) before restarting a crashed watcher.
 * WHY 10 s: gives transient conditions (VPN reconnect, NAS wake-from-sleep)
 * time to resolve without hammering the filesystem.
 */
const RESTART_DELAY_MS = 10_000;

/**
 * How often (ms) to look again for a watch folder that was not there.
 *
 * WHY retry at all: on an always-on machine the app starts at login, often
 * before the network share is reachable, and a share can also drop for a
 * while (server reboot, switch restart). Before this, a show whose folder was
 * missing at that moment was simply not watched until someone restarted the
 * app or re-saved the profile, and nothing on screen said so.
 * WHY forever, unlike the crash cap above: one existence check a minute costs
 * nothing, and a share that comes back hours later must still be picked up
 * with nobody at the keyboard.
 */
export const MISSING_PATH_RETRY_MS = 60_000;

/** Log a reminder every this many failed looks (30 = about every half hour). */
const MISSING_PATH_LOG_EVERY = 30;

/**
 * Detects whether a path is on a network/mapped drive where native fs.watch
 * is unreliable on Windows.
 *
 * WHY: Windows `fs.watch` (used by chokidar with `usePolling: false`) depends on
 * ReadDirectoryChangesW, which doesn't work reliably on:
 *   - UNC paths (\\server\share)
 *   - Mapped drives (O:\, Z:\) pointing to network shares
 *   - Some NAS/SMB mounts
 * Chokidar's polling mode (`usePolling: true`) uses periodic `fs.stat` instead,
 * which works universally but uses more CPU.
 *
 * Heuristic: UNC prefix or a drive letter that `os.networkInterfaces` / GetDriveType
 * can't classify as local. Since Node doesn't expose GetDriveType, we use a simpler
 * check: UNC paths + non-C/D single-letter drives (most mapped network drives use
 * letters like O:, Z:, N:). The user can also force polling via profile config if
 * this heuristic misses their setup.
 */
function isLikelyNetworkPath(watchPath: string): boolean {
  // UNC paths: \\server\share or //server/share
  if (/^[\\/]{2}/.test(watchPath)) return true;

  // Mapped drives on Windows: letters beyond typical local drives (C:, D:, E:)
  // Most network shares are mapped to letters like N:, O:, S:, Z:
  // WHY not just check all non-C drives: USB drives often use E:, F:, G:.
  // We use a generous local range (A-H) and treat I-Z as likely network.
  if (process.platform === "win32") {
    const driveMatch = watchPath.match(/^([A-Za-z]):/);
    if (driveMatch) {
      const letter = driveMatch[1].toUpperCase();
      // A-H: likely local (C=system, D-H=partitions/USB). I-Z: likely network.
      if (letter > "H") return true;
    }
  }

  return false;
}

export class WatcherManager {
  private watchers = new Map<number, WatcherState>();
  /** Pending "look again" timers for shows whose watch folder is missing. */
  private missingPathTimers = new Map<number, NodeJS.Timeout>();
  /** How many times in a row each show's folder has been found missing. */
  private missingPathAttempts = new Map<number, number>();
  private defaultOptions: Required<WatcherOptions> = {
    processExisting: true,
    stabilityThreshold: 2000,
    pollInterval: 250,
  };

  /**
   * Starts watching a folder for the given profile.
   *
   * @param onPromoDetected Optional handler invoked when a file is detected in the
   *        profile's configured local promo folder (promo.localPath + promo.filePattern).
   *        When provided, a second chokidar watcher is started for that folder.
   * @param promoSkipSet    Skip-set for promo folder dedup (keyed "filename\0mtime"),
   *        loaded from download_history with source="promo".
   */
  startWatching(
    profile: IShowProfile,
    onFileDetected: FileDetectedHandler,
    options?: WatcherOptions,
    skipSet?: Set<string>,
    stagingDir?: string,
    onPromoDetected?: FileDetectedHandler,
    promoSkipSet?: Set<string>
  ): void {
    // Only watch folder-type sources
    if (profile.source.type !== "folder") {
      return;
    }

    // A retry may already be waiting from an earlier call; this call replaces it.
    this.clearMissingPathTimer(profile.id);

    // Validate the watch path exists. If not, keep looking: see
    // MISSING_PATH_RETRY_MS for why this must not be a one-off failure.
    let pathExists = false;
    try {
      pathExists = fs.existsSync(profile.source.path);
    } catch {
      pathExists = false;
    }
    if (!pathExists) {
      const attempts = (this.missingPathAttempts.get(profile.id) ?? 0) + 1;
      this.missingPathAttempts.set(profile.id, attempts);
      // Loud the first time, then an occasional reminder, so an outage that
      // lasts all night does not write a line a minute.
      if (attempts === 1) {
        console.error(
          `[Watcher] Path does not exist for profile "${profile.name}": ${profile.source.path}. ` +
            `Will look again every ${MISSING_PATH_RETRY_MS / 1000}s until it is reachable.`
        );
      } else if (attempts % MISSING_PATH_LOG_EVERY === 0) {
        console.warn(
          `[Watcher] Still cannot reach the folder for "${profile.name}" ` +
            `(${attempts} attempts): ${profile.source.path}`
        );
      }
      const timer = setTimeout(() => {
        this.missingPathTimers.delete(profile.id);
        this.startWatching(
          profile,
          onFileDetected,
          options,
          skipSet,
          stagingDir,
          onPromoDetected,
          promoSkipSet
        );
      }, MISSING_PATH_RETRY_MS);
      // Never keep the app alive just to wait for a folder.
      timer.unref?.();
      this.missingPathTimers.set(profile.id, timer);
      return;
    }
    const earlierMisses = this.missingPathAttempts.get(profile.id);
    if (earlierMisses) {
      console.log(
        `[Watcher] Folder for "${profile.name}" is reachable again after ${earlierMisses} ` +
          `attempt(s); starting to watch it.`
      );
      this.missingPathAttempts.delete(profile.id);
    }

    // Stop existing watcher if any
    this.stopWatching(profile.id);

    const opts = { ...this.defaultOptions, ...options };

    // Use processExisting from source config (persisted user preference),
    // falling back to WatcherOptions, then to default true.
    const processExisting = profile.source.processExisting ?? opts.processExisting;

    // Compile the file pattern regex
    let fileRegex: RegExp;
    try {
      fileRegex = new RegExp(profile.source.filePattern);
    } catch (err) {
      console.error(
        `[Watcher] Invalid file pattern for profile "${profile.name}": ${profile.source.filePattern}`
      );
      return;
    }

    // Use polling for network/mapped drives where native fs.watch is unreliable.
    // WHY: Windows ReadDirectoryChangesW doesn't work on many network shares and
    // produces UNKNOWN (errno -4094) errors. Polling is slower but universally safe.
    const usePolling = isLikelyNetworkPath(profile.source.path);
    if (usePolling) {
      console.log(
        `[Watcher] Using polling mode for "${profile.name}" (network path detected: ${profile.source.path})`
      );
    }

    const watcher = chokidar.watch(profile.source.path, {
      ignoreInitial: !processExisting,
      persistent: true,
      usePolling,
      interval: usePolling ? 1000 : undefined, // 1s poll interval for network drives
      awaitWriteFinish: {
        stabilityThreshold: opts.stabilityThreshold,
        pollInterval: opts.pollInterval,
      },
      // Ignore hidden files and common temp files
      ignored: [
        /(^|[\/\\])\../, // Hidden files
        /~$/, // Temp files
        /\.tmp$/i,
        /\.part$/i,
      ],
      depth: WATCH_DEPTH, // The folder itself, never its subfolders
    });

    const state: WatcherState = {
      watcher,
      profile,
      fileRegex,
      isReady: false,
      skipSet,
      stagingDir,
      initArgs: {
        onFileDetected,
        options: opts,
        onPromoDetected,
      },
      restartCount: 0,
    };

    // Handle new files
    watcher.on("add", (filePath) => {
      const filename = path.basename(filePath);

      if (!fileRegex.test(filename)) return;
      // Files set aside in a subfolder are not deliveries (see WATCH_DEPTH).
      if (!isDirectlyInFolder(profile.source.path, filePath)) return;

      // Skip-set check: already processed this file+mtime?
      if (skipSet && skipSet.size > 0) {
        try {
          const stats = fs.statSync(filePath);
          const mtime = String(Math.floor(stats.mtimeMs / 1000));
          if (shouldSkipByHistory(filename, mtime, skipSet)) {
            console.log(`[Watcher] Skipping already-processed file: ${filename}`);
            return;
          }
        } catch {
          // stat failed — proceed with processing (safe fallback)
        }
      }

      // Date filter: skip past-dated files
      if (shouldSkipByDateFilter(filename, profile.source.filePattern, profile.source.dateFilter)) {
        console.log(`[Watcher] Skipping past-dated file: ${filename}`);
        return;
      }

      console.log(`[Watcher] New file detected for "${profile.name}": ${filename}`);

      // Copy/move to staging if file handling is configured and staging dir provided
      const fileHandling = profile.source.fileHandling;
      if (fileHandling && stagingDir) {
        const stagedPath = copyFileToHolding(filePath, stagingDir, fileHandling);
        if (!stagedPath) {
          console.error(`[Watcher] Skipping ${filename} — copy to staging failed`);
          return;
        }
        onFileDetected(stagedPath, profile);
      } else {
        onFileDetected(filePath, profile);
      }
    });

    // Handle file changes (for static filenames that get updated in place)
    if (profile.source.watchForChanges) {
      watcher.on("change", (filePath) => {
        const filename = path.basename(filePath);

        if (!fileRegex.test(filename)) return;

        // Safety cutoff: block re-processing near release time
        if (profile.source.safetyCutoffEnabled !== false) {
          if (shouldSkipBySafetyCutoff(filename, profile)) {
            console.log(`[Watcher] Safety cutoff: skipping update near release for ${filename}`);
            return;
          }
        }

        console.log(`[Watcher] File changed for "${profile.name}": ${filename}`);

        // Copy/move to staging for change events too
        const fileHandling = profile.source.fileHandling;
        if (fileHandling && stagingDir) {
          const stagedPath = copyFileToHolding(filePath, stagingDir, fileHandling);
          if (!stagedPath) {
            console.error(`[Watcher] Skipping ${filename} — copy to staging failed`);
            return;
          }
          onFileDetected(stagedPath, profile);
        } else {
          onFileDetected(filePath, profile);
        }
      });
      console.log(
        `[Watcher] Enabled change detection for "${profile.name}" (static filename mode)`
      );
    }

    // Handle watcher ready
    watcher.on("ready", () => {
      state.isReady = true;
      console.log(`[Watcher] Watching "${profile.name}" at: ${profile.source.path}`);
    });

    // Handle errors — auto-restart on transient Windows failures (errno -4094 etc.)
    watcher.on("error", (error) => {
      console.error(`[Watcher] Error for "${profile.name}":`, error);
      this.handleWatcherCrash(profile.id, "main");
    });

    // ── Promo folder watcher (optional second chokidar instance) ─────────
    // WHY separate: the promo folder is usually a different directory with its
    // own filename pattern. Reusing the main watcher would require overloading
    // the pattern logic and callback routing. A second watcher keeps the two
    // concerns cleanly isolated.
    const promoLocalPath = profile.promo?.localPath;
    const promoPattern = profile.promo?.filePattern;
    if (
      onPromoDetected &&
      profile.promo?.enabled &&
      promoLocalPath &&
      promoPattern &&
      fs.existsSync(promoLocalPath)
    ) {
      let promoRegex: RegExp;
      try {
        promoRegex = new RegExp(promoPattern);
      } catch (err) {
        console.error(
          `[Watcher] Invalid promo pattern for profile "${profile.name}": ${promoPattern}`
        );
        this.watchers.set(profile.id, state);
        return;
      }

      const promoUsePolling = isLikelyNetworkPath(promoLocalPath);
      if (promoUsePolling) {
        console.log(
          `[Watcher] Using polling mode for "${profile.name}" promo watcher (network path: ${promoLocalPath})`
        );
      }

      const promoWatcher = chokidar.watch(promoLocalPath, {
        ignoreInitial: !processExisting,
        persistent: true,
        usePolling: promoUsePolling,
        interval: promoUsePolling ? 1000 : undefined,
        awaitWriteFinish: {
          stabilityThreshold: opts.stabilityThreshold,
          pollInterval: opts.pollInterval,
        },
        ignored: [
          /(^|[\/\\])\../,
          /~$/,
          /\.tmp$/i,
          /\.part$/i,
        ],
        depth: WATCH_DEPTH, // The folder itself, never its subfolders
      });

      promoWatcher.on("add", (filePath) => {
        const filename = path.basename(filePath);
        if (!promoRegex.test(filename)) return;
        // Files set aside in a subfolder are not deliveries (see WATCH_DEPTH).
        if (!isDirectlyInFolder(promoLocalPath, filePath)) return;

        // Promo skip-set dedup (same filename+mtime logic as main)
        if (promoSkipSet && promoSkipSet.size > 0) {
          try {
            const stats = fs.statSync(filePath);
            const mtime = String(Math.floor(stats.mtimeMs / 1000));
            if (shouldSkipByHistory(filename, mtime, promoSkipSet)) {
              console.log(`[Watcher] Skipping already-processed promo: ${filename}`);
              return;
            }
          } catch {
            // stat failed — proceed (safe fallback)
          }
        }

        // Date filter applies to promos too — no point processing past promos
        if (shouldSkipByDateFilter(filename, promoPattern, profile.source.dateFilter)) {
          console.log(`[Watcher] Skipping past-dated promo: ${filename}`);
          return;
        }

        console.log(`[Watcher] New promo detected for "${profile.name}": ${filename}`);
        onPromoDetected(filePath, profile);
      });

      promoWatcher.on("ready", () => {
        console.log(`[Watcher] Watching promos for "${profile.name}" at: ${promoLocalPath}`);
      });

      promoWatcher.on("error", (error) => {
        console.error(`[Watcher] Promo watcher error for "${profile.name}":`, error);
        this.handleWatcherCrash(profile.id, "promo");
      });

      state.promoWatcher = promoWatcher;
      state.promoRegex = promoRegex;
      state.promoSkipSet = promoSkipSet;
    } else if (profile.promo?.enabled && promoLocalPath && !fs.existsSync(promoLocalPath)) {
      // Configured but missing — warn loudly so the user notices
      console.warn(
        `[Watcher] Promo folder does not exist for "${profile.name}": ${promoLocalPath}`
      );
    }

    this.watchers.set(profile.id, state);
  }

  /**
   * Manually triggers a scan of the watch folder.
   * Useful for processing files that arrived while the app was closed.
   *
   * @param freshProfile Optional fresh profile from DB. When provided, overrides
   *   the stale profile stored in watcher state. This ensures the scan uses the
   *   CURRENT filePattern / dateFilter / fileHandling config, not the one from
   *   when the watcher was originally started.
   *   WHY: the user may have changed settings in the UI since the watcher started.
   *   Without this, triggerScan would silently use the old pattern.
   */
  async triggerScan(
    profileId: number,
    onFileDetected: FileDetectedHandler,
    freshProfile?: IShowProfile
  ): Promise<number> {
    const state = this.watchers.get(profileId);
    if (!state) {
      console.warn(`[Watcher] No watcher found for profile ${profileId}`);
      return 0;
    }

    // Use fresh profile if provided, falling back to state for backward compat
    const profile = freshProfile ?? state.profile;
    const { skipSet, stagingDir } = state;
    // Recompile fileRegex from the (possibly updated) profile pattern
    let fileRegex: RegExp;
    try {
      fileRegex = new RegExp(profile.source.filePattern);
    } catch {
      console.error(`[Watcher] Invalid file pattern for "${profile.name}": ${profile.source.filePattern}`);
      return 0;
    }
    let filesFound = 0;

    try {
      const files = fs.readdirSync(profile.source.path);

      for (const filename of files) {
        if (!fileRegex.test(filename)) continue;

        const filePath = path.join(profile.source.path, filename);
        const stats = fs.statSync(filePath);
        if (!stats.isFile()) continue;

        // Skip-set check
        if (skipSet && skipSet.size > 0) {
          const mtime = String(Math.floor(stats.mtimeMs / 1000));
          if (shouldSkipByHistory(filename, mtime, skipSet)) continue;
        }

        // Date filter
        if (shouldSkipByDateFilter(filename, profile.source.filePattern, profile.source.dateFilter)) continue;

        filesFound++;

        // Copy/move to staging if configured
        const fileHandling = profile.source.fileHandling;
        if (fileHandling && stagingDir) {
          const stagedPath = copyFileToHolding(filePath, stagingDir, fileHandling);
          if (!stagedPath) {
            console.error(`[Watcher] Skipping ${filename} — copy to staging failed`);
            continue;
          }
          onFileDetected(stagedPath, profile);
        } else {
          onFileDetected(filePath, profile);
        }
      }
    } catch (err) {
      console.error(`[Watcher] Scan error for "${profile.name}":`, err);
    }

    return filesFound;
  }

  /**
   * Manually triggers a scan of the LOCAL PROMO folder for a profile.
   *
   * WHY a separate method (vs. extending triggerScan): the main folder and the
   * promo folder have independent paths, regexes, skip-sets, and callbacks.
   * Bundling them would require the caller to ask for "main + promo together"
   * even when they only want one. Keeping them separate lets the UI offer
   * "Re-process Promos" without re-running the main folder scan.
   *
   * WHY skip-set is bypassed: this method exists for the explicit "re-process
   * everything in the promo folder" intent. Honoring the skip-set would silently
   * drop already-recorded files, defeating the purpose of the operation.
   * The date filter (today_future / all) is still respected, matching the user's
   * stated requirement to honor their date scope preference.
   *
   * @returns Number of promo files matched and dispatched to the callback
   */
  /**
   * @param freshProfile Optional fresh profile from DB — same rationale as triggerScan.
   *   When the user edits the promo filePattern in the UI and clicks "Re-process",
   *   the NEW pattern should be used, not the one from when the watcher started.
   */
  async triggerPromoScan(
    profileId: number,
    onPromoDetected: FileDetectedHandler,
    freshProfile?: IShowProfile
  ): Promise<number> {
    const state = this.watchers.get(profileId);
    if (!state) {
      console.warn(`[Watcher] No watcher found for profile ${profileId} (promo scan)`);
      return 0;
    }

    // Use fresh profile if provided, falling back to state for backward compat
    const profile = freshProfile ?? state.profile;
    const promoLocalPath = profile.promo?.localPath;
    const promoPattern = profile.promo?.filePattern;

    if (!profile.promo?.enabled || !promoLocalPath || !promoPattern) {
      console.log(`[Watcher] Promo scan skipped for "${profile.name}" — promo not configured for local folder`);
      return 0;
    }

    if (!fs.existsSync(promoLocalPath)) {
      console.warn(`[Watcher] Promo folder does not exist for "${profile.name}": ${promoLocalPath}`);
      return 0;
    }

    let promoRegex: RegExp;
    try {
      promoRegex = new RegExp(promoPattern);
    } catch {
      console.error(`[Watcher] Invalid promo pattern for "${profile.name}": ${promoPattern}`);
      return 0;
    }

    let filesFound = 0;
    try {
      const files = fs.readdirSync(promoLocalPath);
      for (const filename of files) {
        if (!promoRegex.test(filename)) continue;

        const filePath = path.join(promoLocalPath, filename);
        const stats = fs.statSync(filePath);
        if (!stats.isFile()) continue;

        // Date filter still applies — respects the user's "current and future days only" pref.
        if (shouldSkipByDateFilter(filename, promoPattern, profile.source.dateFilter)) {
          continue;
        }

        filesFound++;
        onPromoDetected(filePath, profile);
      }
    } catch (err) {
      console.error(`[Watcher] Promo scan error for "${profile.name}":`, err);
    }

    return filesFound;
  }

  /**
   * Handles a crashed watcher by closing the dead handle and scheduling a restart.
   *
   * WHY: Windows errno -4094 (UNKNOWN) occurs on network drives, VPN drops, or
   * when the OS exhausts its change notification handle pool. The watcher handle
   * becomes invalid and stops emitting events. Without recovery, the profile
   * silently stops detecting new files until the app is manually restarted.
   *
   * @param profileId  - Profile whose watcher crashed
   * @param which      - "main" or "promo" — identifies which watcher to restart
   */
  private handleWatcherCrash(profileId: number, which: "main" | "promo"): void {
    const state = this.watchers.get(profileId);
    if (!state) return;

    const count = state.restartCount ?? 0;
    if (count >= MAX_AUTO_RESTARTS) {
      console.error(
        `[Watcher] ${which} watcher for "${state.profile.name}" has crashed ${count} times — ` +
          `giving up auto-restart. Restart the app or re-save the profile to retry.`
      );
      return;
    }

    state.restartCount = count + 1;
    const label = which === "promo" ? "promo watcher" : "watcher";

    console.warn(
      `[Watcher] Auto-restarting ${label} for "${state.profile.name}" ` +
        `in ${RESTART_DELAY_MS / 1000}s (attempt ${state.restartCount}/${MAX_AUTO_RESTARTS})...`
    );

    setTimeout(() => {
      // Verify the state still exists (profile may have been removed while waiting)
      const current = this.watchers.get(profileId);
      if (!current || !current.initArgs) return;

      if (which === "main") {
        // Close the dead watcher, then fully restart via startWatching
        // (which also handles promo watcher setup)
        current.watcher.close().catch(() => {});
        if (current.promoWatcher) {
          current.promoWatcher.close().catch(() => {});
        }
        this.watchers.delete(profileId);

        const restartCount = current.restartCount ?? 0;
        console.log(`[Watcher] Restarting watcher for "${current.profile.name}"...`);

        this.startWatching(
          current.profile,
          current.initArgs.onFileDetected,
          { ...current.initArgs.options, processExisting: false },
          current.skipSet,
          current.stagingDir,
          current.initArgs.onPromoDetected,
          current.promoSkipSet
        );

        // Carry the restart count forward so the cap is enforced
        const restarted = this.watchers.get(profileId);
        if (restarted) restarted.restartCount = restartCount;
      } else {
        // Promo watcher crash — only restart the promo watcher
        if (current.promoWatcher) {
          current.promoWatcher.close().catch(() => {});
        }

        const promoLocalPath = current.profile.promo?.localPath;
        const promoPattern = current.profile.promo?.filePattern;
        if (!promoLocalPath || !promoPattern || !fs.existsSync(promoLocalPath)) return;

        let promoRegex: RegExp;
        try {
          promoRegex = new RegExp(promoPattern);
        } catch {
          return;
        }

        // Always use polling on restart — native events already failed once
        console.log(`[Watcher] Restarting promo watcher for "${current.profile.name}" (polling mode)...`);

        const promoWatcher = chokidar.watch(promoLocalPath, {
          ignoreInitial: true, // Don't re-process existing files on restart
          persistent: true,
          usePolling: true,
          interval: 1000,
          awaitWriteFinish: {
            stabilityThreshold: current.initArgs.options.stabilityThreshold,
            pollInterval: current.initArgs.options.pollInterval,
          },
          ignored: [/(^|[\/\\])\.\./, /~$/, /\.tmp$/i, /\.part$/i],
          depth: WATCH_DEPTH, // The folder itself, never its subfolders
        });

        promoWatcher.on("add", (filePath) => {
          const filename = path.basename(filePath);
          if (!promoRegex.test(filename)) return;
          if (!isDirectlyInFolder(promoLocalPath, filePath)) return;
          if (current.promoSkipSet && current.promoSkipSet.size > 0) {
            try {
              const stats = fs.statSync(filePath);
              const mtime = String(Math.floor(stats.mtimeMs / 1000));
              if (shouldSkipByHistory(filename, mtime, current.promoSkipSet)) return;
            } catch { /* proceed */ }
          }
          if (shouldSkipByDateFilter(filename, promoPattern, current.profile.source.dateFilter)) return;
          console.log(`[Watcher] New promo detected for "${current.profile.name}": ${filename}`);
          current.initArgs!.onPromoDetected!(filePath, current.profile);
        });

        promoWatcher.on("ready", () => {
          console.log(`[Watcher] Promo watcher restarted for "${current.profile.name}" at: ${promoLocalPath}`);
        });

        promoWatcher.on("error", (error) => {
          console.error(`[Watcher] Promo watcher error for "${current.profile.name}":`, error);
          this.handleWatcherCrash(profileId, "promo");
        });

        current.promoWatcher = promoWatcher;
        current.promoRegex = promoRegex;
      }
    }, RESTART_DELAY_MS);
  }

  /**
   * Stops watching for a specific profile.
   */
  stopWatching(profileId: number): void {
    // A show that is stopped (deactivated, deleted, re-saved) must not be
    // brought back later by a retry that was waiting for its folder.
    this.clearMissingPathTimer(profileId);
    this.missingPathAttempts.delete(profileId);
    const state = this.watchers.get(profileId);
    if (!state) {
      return;
    }

    state.watcher.close().catch((err) => {
      console.error(`[Watcher] Error closing watcher for profile ${profileId}:`, err);
    });
    // Close the promo watcher too if it was started
    if (state.promoWatcher) {
      state.promoWatcher.close().catch((err) => {
        console.error(`[Watcher] Error closing promo watcher for profile ${profileId}:`, err);
      });
    }
    this.watchers.delete(profileId);
  }

  /**
   * Stops all watchers.
   */
  stopAll(): void {
    for (const [profileId, state] of this.watchers) {
      state.watcher.close().catch((err) => {
        console.error(`[Watcher] Error closing watcher for profile ${profileId}:`, err);
      });
      if (state.promoWatcher) {
        state.promoWatcher.close().catch((err) => {
          console.error(`[Watcher] Error closing promo watcher for profile ${profileId}:`, err);
        });
      }
    }
    this.watchers.clear();
    for (const timer of this.missingPathTimers.values()) clearTimeout(timer);
    this.missingPathTimers.clear();
    this.missingPathAttempts.clear();
  }

  /** Cancels a pending "look again for the folder" timer, if there is one. */
  private clearMissingPathTimer(profileId: number): void {
    const timer = this.missingPathTimers.get(profileId);
    if (timer) clearTimeout(timer);
    this.missingPathTimers.delete(profileId);
  }

  /** True while a show is waiting for its watch folder to become reachable. */
  isWaitingForPath(profileId: number): boolean {
    return this.missingPathTimers.has(profileId);
  }

  /**
   * Returns the number of active watchers.
   */
  getActiveCount(): number {
    return this.watchers.size;
  }

  /**
   * Checks if a specific profile is being watched.
   */
  isWatching(profileId: number): boolean {
    return this.watchers.has(profileId);
  }
}
