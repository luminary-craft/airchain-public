/**
 * Background auto-update for the air machine.
 *
 * Shape of the thing:
 *   - check GitHub for a new release a minute after launch, then every 6 hours
 *   - download it quietly in the background as soon as one exists
 *   - do NOT install on quit (electron-updater's default), because quitting is
 *     exactly when an operator is watching something else
 *   - instead, poll every 5 minutes and install only when updateWindow.ts says
 *     the clock and the release queue both allow it
 *
 * WHY not autoInstallOnAppQuit: an update installs by relaunching the app. On a
 * host that delivers audio to air, an unlucky restart drops a release. The gate
 * in updateWindow.ts is the safety interlock; this module is the plumbing.
 */
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import pkg from "electron-updater";
import { getConnection } from "../database/connection";
import { logger } from "../utils/logger";
import { readSettings } from "../utils/settingsFile";
import {
  resolveUpdateSettings,
  shouldInstallUpdate,
  type UpdateSettings,
} from "./updateWindow";
import { resolveDownloadProgress, shouldStartUpdateCheck } from "./updateProgress";

// electron-updater ships CommonJS; the named export is not reachable via ESM
// destructuring in the bundled main process.
const { autoUpdater } = pkg;

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
const INSTALL_POLL_MS = 5 * 60 * 1000; // 5 minutes
const INITIAL_CHECK_DELAY_MS = 60 * 1000; // 1 minute after launch
/** Minutes of clear air required before a release for a restart to be allowed. */
const RELEASE_GUARD_MINUTES = 30;

export type UpdateState =
  | "disabled"
  | "idle"
  | "checking"
  | "downloading"
  | "ready"
  | "error";

interface UpdateStatus {
  state: UpdateState;
  currentVersion: string;
  /** Version available/downloaded, when known. */
  availableVersion: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  /** Why the last install attempt was declined — surfaced in Settings. */
  lastDecision: string | null;
  /** 0-100 while downloading, null otherwise. */
  downloadPercent: number | null;
  /** Megabytes of the new installer assembled so far; null when unknown. */
  downloadedMb: number | null;
  /** Full size of the new installer in megabytes; null when unknown. */
  totalMb: number | null;
}

/**
 * What is known about the download in progress. Kept apart from `status`
 * because these are raw inputs; getUpdateStatus() turns them into what the
 * operator sees.
 */
const download: {
  /** electron-updater's own percentage; unreliable for differential downloads. */
  libraryPercent: number | null;
  /** Installer filename from the update feed, e.g. "Airchain-Setup-0.2.11.exe". */
  fileName: string | null;
  totalBytes: number | null;
} = { libraryPercent: null, fileName: null, totalBytes: null };

const status: UpdateStatus = {
  state: "idle",
  currentVersion: app.getVersion?.() ?? "0.0.0",
  availableVersion: null,
  lastCheckedAt: null,
  lastError: null,
  lastDecision: null,
  downloadPercent: null,
  downloadedMb: null,
  totalMb: null,
};

let timers: NodeJS.Timeout[] = [];
/** Last 10%-step written to the log for the current download; -1 = none yet. */
let lastLoggedMilestone = -1;

/**
 * Size of the partially assembled installer, or null if it cannot be read.
 *
 * electron-updater writes the download to `temp-<installer name>` inside its
 * pending-update cache folder. That naming is the library's internal detail,
 * so every step here is optional: anything unexpected returns null and the
 * caller falls back to the library's own percentage.
 */
function measurePartialDownload(): number | null {
  try {
    if (!download.fileName) return null;
    const cacheDir = (
      autoUpdater as unknown as { downloadedUpdateHelper?: { cacheDirForPendingUpdate?: string } }
    ).downloadedUpdateHelper?.cacheDirForPendingUpdate;
    if (!cacheDir) return null;
    return fs.statSync(path.join(cacheDir, `temp-${download.fileName}`)).size;
  } catch {
    // Not started yet, already renamed on completion, or the layout changed.
    return null;
  }
}

/**
 * Current status for the Settings panel.
 *
 * While downloading, progress is measured fresh on every call (the panel polls)
 * rather than taken from the library's event, whose percentage ran far ahead of
 * reality on a differential download — see updateProgress.ts.
 */
export const getUpdateStatus = (): UpdateStatus => {
  if (status.state !== "downloading") return { ...status };
  const progress = resolveDownloadProgress({
    libraryPercent: download.libraryPercent,
    bytesOnDisk: measurePartialDownload(),
    totalBytes: download.totalBytes,
  });
  return {
    ...status,
    downloadPercent: progress.percent,
    downloadedMb: progress.downloadedMb,
    totalMb: progress.totalMb,
  };
};

/**
 * Soonest pending release, or null when the queue is empty.
 *
 * WHY only 'pending': released/confirmed rows are history, and an errored row
 * is not going to fire. Those must not hold an update hostage forever.
 */
function getNextReleaseAt(): Date | null {
  try {
    const row = getConnection()
      .prepare(
        `SELECT MIN(release_time) AS next FROM release_queue WHERE status = 'pending'`
      )
      .get() as { next: string | null } | undefined;

    if (!row?.next) return null;
    const parsed = new Date(row.next);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  } catch (error) {
    // WHY null-on-error is NOT the safe default here — it would remove the
    // interlock. Return a far-future sentinel instead so the gate blocks.
    logger.error("[Updater] Could not read release queue; blocking install:", error);
    return new Date(Date.now() + 60 * 60 * 1000);
  }
}

/** Evaluates the gate and installs when allowed. */
function tryInstall(settings: UpdateSettings): void {
  const decision = shouldInstallUpdate({
    now: new Date(),
    quietStartHour: settings.quietStartHour,
    quietEndHour: settings.quietEndHour,
    updateReady: status.state === "ready",
    nextReleaseAt: getNextReleaseAt(),
    guardMinutes: RELEASE_GUARD_MINUTES,
  });

  status.lastDecision = decision.reason;

  if (!decision.install) {
    // Only log the interesting case — a ready update that is being held back.
    if (status.state === "ready") {
      logger.info(`[Updater] Holding update ${status.availableVersion}: ${decision.reason}`);
    }
    return;
  }

  logger.info(
    `[Updater] Installing ${status.availableVersion} and restarting (${decision.reason})`
  );
  // isSilent = true, isForceRunAfter = true — come back up unattended.
  autoUpdater.quitAndInstall(true, true);
}

/**
 * Starts the updater. Safe to call unconditionally — it no-ops in development
 * and when updates are switched off.
 */
export function initUpdateService(): void {
  // WHY packaged-only: electron-updater throws in dev unless a dev-app-update.yml
  // is present, and a dev build has no installer to replace anyway.
  if (!app.isPackaged) {
    status.state = "disabled";
    logger.info("[Updater] Disabled — not a packaged build");
    return;
  }

  const settings = resolveUpdateSettings(readSettings());
  if (!settings.enabled) {
    status.state = "disabled";
    logger.info("[Updater] Disabled by settings");
    return;
  }

  autoUpdater.logger = logger;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = false;

  autoUpdater.on("checking-for-update", () => {
    status.state = "checking";
    status.lastCheckedAt = new Date().toISOString();
  });

  autoUpdater.on("update-available", (info) => {
    const version = info?.version ?? null;
    // WHY the guard: this event also fires for a re-check of a version that is
    // already downloading. Resetting progress then made a running download look
    // restarted. Only a genuinely new download starts from zero.
    const alreadyDownloading = status.state === "downloading" && status.availableVersion === version;
    status.state = "downloading";
    status.availableVersion = version;
    if (!alreadyDownloading) {
      const file = info?.files?.[0];
      download.libraryPercent = 0;
      download.fileName = file?.url ? path.basename(file.url) : null;
      download.totalBytes = typeof file?.size === "number" ? file.size : null;
      lastLoggedMilestone = -1;
      logger.info(`[Updater] Update available: ${version} — downloading`);
    }
  });

  autoUpdater.on("update-not-available", () => {
    status.state = "idle";
    status.availableVersion = null;
    status.downloadPercent = null;
  });

  autoUpdater.on("download-progress", (p) => {
    download.libraryPercent = p.percent;
    // Log real progress (what is on disk), at each 10% step only: this event
    // fires about once a second for the whole download.
    const progress = getUpdateStatus();
    const milestone = Math.floor((progress.downloadPercent ?? 0) / 10) * 10;
    if (milestone > lastLoggedMilestone) {
      lastLoggedMilestone = milestone;
      logger.info(
        `[Updater] Download ${progress.downloadPercent ?? "?"}%` +
          (progress.downloadedMb !== null ? ` (${progress.downloadedMb} of ${progress.totalMb} MB)` : "")
      );
    }
  });

  autoUpdater.on("update-downloaded", (info) => {
    status.state = "ready";
    status.availableVersion = info?.version ?? status.availableVersion;
    status.downloadPercent = 100;
    status.downloadedMb = status.totalMb = null;
    logger.info(
      `[Updater] Update ${status.availableVersion} downloaded; waiting for the install window`
    );
    // Try immediately — the window may already be open.
    tryInstall(settings);
  });

  autoUpdater.on("error", (error) => {
    status.state = "error";
    status.lastError = String(error);
    // WHY not fatal: a broken update feed, an offline moment, or a rate limit
    // must never take down ingest. We log and retry on the next tick.
    logger.error("[Updater] Update check/download failed:", error);
  });

  const check = (): void => {
    // The 6-hourly timer must not disturb a download either (see checkForUpdatesNow).
    if (!shouldStartUpdateCheck(status.state)) return;
    autoUpdater.checkForUpdates().catch((error) => {
      status.state = "error";
      status.lastError = String(error);
      logger.error("[Updater] checkForUpdates threw:", error);
    });
  };

  timers.push(setTimeout(check, INITIAL_CHECK_DELAY_MS));
  timers.push(setInterval(check, CHECK_INTERVAL_MS));
  timers.push(setInterval(() => tryInstall(settings), INSTALL_POLL_MS));

  logger.info(
    `[Updater] Enabled — install window ${settings.quietStartHour}:00-${settings.quietEndHour}:00, ` +
      `${RELEASE_GUARD_MINUTES} min release guard`
  );
}

/** Clears timers. Call on quit so a pending check can't fire mid-shutdown. */
export function stopUpdateService(): void {
  for (const t of timers) {
    clearTimeout(t);
    clearInterval(t);
  }
  timers = [];
}

/** Manual "check now" from Settings. */
export async function checkForUpdatesNow(): Promise<UpdateStatus> {
  if (!app.isPackaged) return getUpdateStatus();
  // WHY refuse mid-download: a re-check cannot speed the download up or restart
  // it (electron-updater answers "already in progress"). It only re-fired the
  // events that reset the progress the operator was watching.
  if (!shouldStartUpdateCheck(status.state)) {
    logger.info(`[Updater] Check Now ignored — already ${status.state}`);
    return getUpdateStatus();
  }
  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    status.state = "error";
    status.lastError = String(error);
    logger.error("[Updater] Manual check failed:", error);
  }
  return getUpdateStatus();
}

/**
 * Operator-initiated install, bypassing the quiet window.
 *
 * WHY allow the bypass: the window exists to protect an unattended machine. An
 * operator who is present and has decided to restart knows better than the gate.
 */
export function installUpdateNow(): { ok: boolean; error?: string } {
  if (status.state !== "ready") {
    return { ok: false, error: "No downloaded update is ready to install" };
  }
  logger.info(`[Updater] Operator-initiated install of ${status.availableVersion}`);
  autoUpdater.quitAndInstall(true, true);
  return { ok: true };
}
