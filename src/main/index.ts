import { app, BrowserWindow, Menu, Tray, nativeImage, dialog, session } from "electron";
import path from "node:path";
import { registerIpcHandlers } from "./ipc/handlers";
import { setEngineRef } from "./ipc/engineHandlers";
import { setProfileEngineRef } from "./ipc/profileHandlers";
import { registerCalendarHandlers } from "./ipc/calendarHandlers";
import { registerEmailHandlers } from "./ipc/emailHandlers";
import { registerTodoHandlers } from "./ipc/todoHandlers";
import { loadProfiles } from "./database/db";
import { getConnection, getDatabaseLoadError, isStubDatabase } from "./database";
import { ProfileEngine } from "./engine/profile-engine";
import { registerErrorHandlers } from "./utils/errorHandler";
import { getReleaseScheduler } from "./engine/release-scheduler";
import fs from "node:fs";
import { pruneJobsOlderThanDays, resetStaleActiveJobs } from "./database/repositories/jobRepo";
import { encryptLegacyPlaintextPasswords } from "./database/repositories/profileRepo";
import { encryptSecret, isEncryptedSecret } from "./utils/secretStore";
import { exportJobsCsvToFile } from "./services/jobExportService";
import { closeConnection } from "./database";
import { ftpService } from "./services/ftpService";
import { sftpService } from "./services/sftpService";
import { applyStartupSettings, resolveStartupSettings } from "./services/startupService";
import { readSettings } from "./utils/settingsFile";
import { initUpdateService, stopUpdateService } from "./services/updateService";
import { resolveRendererTarget } from "./utils/rendererTarget";
import { verifyFfmpegBinary } from "./utils/ffmpegBinary";
import { verifyWhisperRuntime } from "./services/speechRecognizer";

// Register error handlers FIRST - before anything else that might crash
registerErrorHandlers();

// WHY: The engine watches folders, polls FTP, and releases files on timers.
// Two concurrent instances (e.g. a dev run alongside the installed app, which
// share the same userData/database) would double-download and double-release.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  console.warn("[Main] Another instance is already running — quitting this one.");
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let engine: ProfileEngine | null = null;
let releaseScheduler = getReleaseScheduler();

let autoExportTimeout: NodeJS.Timeout | null = null;
let autoExportRescanInterval: NodeJS.Timeout | null = null;
let autoExportConfigSignature: string | null = null;

const pruneRetentionJobs = (): void => {
  try {
    // WHY: Keep retention configurable without needing a full settings service.
    // Settings are stored in userData/settings.json by dialogHandlers.
    const settingsPath = path.join(app.getPath("userData"), "settings.json");
    let retentionDays = 30;

    if (fs.existsSync(settingsPath)) {
      const raw = fs.readFileSync(settingsPath, "utf8");
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const val = Number(parsed["jobs.retentionDays"]);
      if (Number.isFinite(val) && val > 0) retentionDays = Math.floor(val);
    }

    const deleted = pruneJobsOlderThanDays(retentionDays);
    if (deleted > 0) {
      console.log(`[Jobs] Pruned ${deleted} job(s) older than ${retentionDays} days`);
    }
  } catch (error) {
    console.warn("[Jobs] Failed to prune jobs:", error);
  }
};

interface AutoExportConfig {
  enabled: boolean;
  dir: string;
  timeHHMM: string;
  lastNDays: number;
  limit: number;
}

/**
 * Load settings.json (best-effort).
 *
 * WHY: This app currently uses a lightweight JSON settings store. Scheduled tasks
 * must tolerate missing/corrupt settings and fall back safely.
 */
const loadSettingsSnapshot = (): Record<string, unknown> => {
  try {
    const settingsPath = path.join(app.getPath("userData"), "settings.json");
    if (!fs.existsSync(settingsPath)) return {};
    const raw = fs.readFileSync(settingsPath, "utf8");
    return JSON.parse(raw) as Record<string, unknown>;
  } catch (error) {
    console.warn("[Settings] Failed to read settings.json:", error);
    return {};
  }
};

/**
 * Parses a HH:MM time string.
 */
const parseTimeHHMM = (raw: unknown): { hours: number; minutes: number } | null => {
  if (typeof raw !== "string") return null;
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  if (hours < 0 || hours > 23) return null;
  if (minutes < 0 || minutes > 59) return null;
  return { hours, minutes };
};

/**
 * Reads the auto-export configuration from settings with safe defaults.
 */
const getAutoExportConfig = (): AutoExportConfig => {
  const settings = loadSettingsSnapshot();

  const enabled = Boolean(settings["jobs.autoExport.enabled"]);

  const defaultDir = path.join(app.getPath("userData"), "exports");
  const dirRaw = settings["jobs.autoExport.dir"];
  const dir = typeof dirRaw === "string" && dirRaw.trim().length > 0 ? dirRaw : defaultDir;

  const timeRaw = settings["jobs.autoExport.time"];
  const timeHHMM = typeof timeRaw === "string" && parseTimeHHMM(timeRaw) ? timeRaw : "02:00";

  const lastNDaysRaw = Number(settings["jobs.autoExport.lastNDays"]);
  // WHY: Daily exports should usually be bounded to avoid giant files.
  const lastNDays = Number.isFinite(lastNDaysRaw) && lastNDaysRaw > 0 ? Math.floor(lastNDaysRaw) : 1;

  const limitRaw = Number(settings["jobs.autoExport.limit"]);
  // WHY: Keep a hard cap even when config is missing.
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : 5000;

  return { enabled, dir, timeHHMM, lastNDays, limit };
};

/**
 * Computes the next time (local) that matches the configured HH:MM.
 */
const getNextRunAt = (timeHHMM: string, now: Date = new Date()): Date => {
  const parsed = parseTimeHHMM(timeHHMM);
  // WHY: If parsing fails, fall back to a reasonable default.
  const hours = parsed?.hours ?? 2;
  const minutes = parsed?.minutes ?? 0;

  const next = new Date(now);
  next.setSeconds(0, 0);
  next.setHours(hours, minutes, 0, 0);

  // If today's time already passed, schedule for tomorrow.
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + 1);
  }

  return next;
};

/**
 * Runs a single auto-export to a dated CSV file.
 */
const runAutoExportOnce = (config: AutoExportConfig): void => {
  try {
    const datePart = new Date().toISOString().split("T")[0];
    const filePath = path.join(config.dir, `jobs_auto_export_${datePart}.csv`);

    const result = exportJobsCsvToFile({
      filePath,
      lastNDays: config.lastNDays,
      limit: config.limit,
    });

    console.log(`[Jobs] Auto-export wrote ${result.rows} row(s) to ${filePath}`);
  } catch (error) {
    console.warn("[Jobs] Auto-export failed:", error);
  }
};

/**
 * Schedules daily auto-export based on settings.
 *
 * WHY: We use a setTimeout-based scheduler so we can target a specific time-of-day.
 * We also periodically rescan settings so changes take effect without a restart.
 */
const ensureAutoExportScheduled = (): void => {
  const config = getAutoExportConfig();
  const signature = JSON.stringify(config);

  // If disabled, ensure timers are cleared.
  if (!config.enabled) {
    if (autoExportTimeout) clearTimeout(autoExportTimeout);
    autoExportTimeout = null;
    autoExportConfigSignature = signature;
    return;
  }

  // If config didn't change and we already have a timer, keep it.
  if (autoExportTimeout && autoExportConfigSignature === signature) {
    return;
  }

  // Reset any existing timer.
  if (autoExportTimeout) {
    clearTimeout(autoExportTimeout);
    autoExportTimeout = null;
  }

  autoExportConfigSignature = signature;

  const nextRunAt = getNextRunAt(config.timeHHMM);
  const delayMs = Math.max(0, nextRunAt.getTime() - Date.now());
  console.log(`[Jobs] Auto-export scheduled for ${nextRunAt.toLocaleString()}`);

  autoExportTimeout = setTimeout(() => {
    // Re-read settings at execution time.
    const latest = getAutoExportConfig();
    if (latest.enabled) {
      runAutoExportOnce(latest);
    }

    // Schedule the next run.
    autoExportTimeout = null;
    ensureAutoExportScheduled();
  }, delayMs);
};

const createWindow = (): void => {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    // WHY: dev runs and the taskbar otherwise show the default Electron icon;
    // packaged builds also get their exe icon from electron-builder.yml.
    icon: path.join(__dirname, "../../assets/icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "../preload/preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  const isDev = !app.isPackaged;
  const bundledRenderer = path.join(__dirname, "../renderer/index.html");

  // WHY resolveRendererTarget: electron-vite exports ELECTRON_RENDERER_URL with
  // the port it actually bound. Never guess a port here — a guess that lands on
  // another Vite project's dev server loads successfully, so it fails silently
  // as a blank window wearing someone else's title.
  const target = resolveRendererTarget(process.env, app.isPackaged);

  if (target.kind === "url") {
    console.log(`[Main] Loading renderer from dev server: ${target.url}`);
    mainWindow.loadURL(target.url).catch((err) => {
      console.error("[Main] Failed to load dev server URL:", err);
      mainWindow?.loadFile(bundledRenderer);
    });
  } else {
    if (isDev) {
      // Reached when running the built main process outside `electron-vite dev`.
      console.warn("[Main] ELECTRON_RENDERER_URL not set — loading the built renderer.");
    }
    void mainWindow.loadFile(bundledRenderer);
  }

  mainWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on("ready-to-show", () => {
    // WHY --hidden: the login item registered by startupService passes this so
    // a machine booting unattended comes up with the engine running in the tray
    // instead of a window grabbing focus on every login. The engine starts
    // either way — this only controls whether the window is shown.
    if (process.argv.includes("--hidden")) {
      console.log("[Main] Started with --hidden; staying in the tray");
      return;
    }
    mainWindow?.show();
  });
};

const createTray = (): void => {
  const trayIconPath = path.join(__dirname, "../../assets/icon.png");
  const exists = fs.existsSync(trayIconPath);

  const fallbackPng =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNgYAAAAAMAAWgmWQ0AAAAASUVORK5CYII=";
  let trayImage = exists
    ? nativeImage.createFromPath(trayIconPath)
    : nativeImage.createFromDataURL(fallbackPng);
  if (trayImage.isEmpty()) {
    trayImage = nativeImage.createFromDataURL(fallbackPng);
  }

  tray = new Tray(trayImage);

  const contextMenu = Menu.buildFromTemplate([
    {
      label: "Open Airchain",
      click: () => {
        mainWindow?.show();
      },
    },
    {
      label: "Quit",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setToolTip("Airchain");
  tray.setContextMenu(contextMenu);
  tray.on("double-click", () => {
    mainWindow?.show();
  });
};

app.on("before-quit", () => {
  isQuitting = true;

  if (autoExportTimeout) {
    clearTimeout(autoExportTimeout);
    autoExportTimeout = null;
  }
  if (autoExportRescanInterval) {
    clearInterval(autoExportRescanInterval);
    autoExportRescanInterval = null;
  }

  // WHY: a pending update check firing mid-shutdown would log against a
  // half-torn-down app, and its callbacks could outlive the database.
  stopUpdateService();

  // Stop services
  if (engine) {
    engine.stop();
  }

  if (releaseScheduler) {
    releaseScheduler.stop();
  }

  // WHY: FTP/SFTP services keep pooled connections plus a reaper interval
  // alive. Without an explicit shutdown, quitting can strand sockets on the
  // remote server until it times them out.
  try {
    ftpService.shutdown();
  } catch (error) {
    console.warn("[Shutdown] FTP shutdown failed:", error);
  }
  sftpService.shutdown().catch((error) => {
    console.warn("[Shutdown] SFTP shutdown failed:", error);
  });
});

app.on("will-quit", () => {
  // WHY: will-quit fires after all windows are closed — the last safe moment
  // to close the DB so any shutdown-time writes (job status, release queue)
  // are flushed before the process exits.
  try {
    closeConnection();
  } catch (error) {
    console.warn("[Shutdown] Database close failed:", error);
  }
});

// When a second instance is launched, surface the existing window instead.
app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(() => {
  // WHY: Skip startup entirely when another instance holds the lock —
  // app.quit() above is asynchronous, so whenReady can still resolve.
  if (!gotSingleInstanceLock) return;

  // WHY: In production, silently running on a stubbed DB would lead to confusing
  // data loss and inconsistent behavior. Fail fast with a clear message.
  getConnection();
  if (app.isPackaged && isStubDatabase()) {
    const loadError = getDatabaseLoadError();

    dialog.showErrorBox(
      "Airchain can't open its database",
      `Airchain has to close. It has not deleted any shows or settings.\n\n` +
        `Reason: ${loadError?.message ?? "unknown"}\n\n` +
        `Restart the computer and try again. If that doesn't help, check that your antivirus or Windows Security isn't blocking Airchain, then run the installer again.\n\n` +
        `If it keeps happening, report the reason above at github.com/luminary-craft/airchain-public/issues. ` +
        `More detail is in ${path.join(app.getPath("userData"), "logs", "main.log")}`
    );

    // WHY: Quitting avoids running the engine against a partial persistence layer.
    app.quit();
    return;
  }

  // Audio processing is the whole point of the app — if ffmpeg is unreachable
  // every job will fail one-by-one with a buried ENOENT. Say so once, loudly,
  // at boot instead. (A packaged build that lost its asarUnpack entry stalled
  // the pipeline for three days looking exactly like a quiet week.)
  verifyFfmpegBinary();

  // Speech recognition is optional (the tag review degrades gracefully without
  // it), but a build that silently lost it would review promos with less
  // information and nobody would know. Say so once at boot.
  verifyWhisperRuntime();

  // WHY: loadProfiles() returns the full profile list from the database.
  // We need to pass these to engine.start() below so it registers watchers/pollers.
  const allProfiles = loadProfiles();

  // WHY: The job queue is in-memory — anything still marked active in the DB
  // was orphaned by a crash/hard quit and can never complete.
  const staleJobs = resetStaleActiveJobs();
  if (staleJobs > 0) {
    console.log(`[Jobs] Marked ${staleJobs} stale in-flight job(s) as failed after restart`);
  }

  // One-time secrets-at-rest upgrade: encrypt any plaintext passwords left
  // from before the safeStorage work (idempotent; no-op once done).
  const migratedSecrets = encryptLegacyPlaintextPasswords();
  if (migratedSecrets > 0) {
    console.log(`[Secrets] Encrypted stored passwords for ${migratedSecrets} profile(s)`);
  }
  try {
    const settingsPath = path.join(app.getPath("userData"), "settings.json");
    if (fs.existsSync(settingsPath)) {
      const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as Record<string, unknown>;
      const smtpPass = settings["email.smtp.password"];
      if (typeof smtpPass === "string" && smtpPass && !isEncryptedSecret(smtpPass)) {
        settings["email.smtp.password"] = encryptSecret(smtpPass);
        fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
        console.log("[Secrets] Encrypted stored SMTP password");
      }
    }
  } catch (error) {
    console.warn("[Secrets] SMTP password migration failed:", error);
  }

  // Run job retention pruning once at startup and then daily.
  pruneRetentionJobs();
  setInterval(pruneRetentionJobs, 24 * 60 * 60 * 1000);

  // Schedule daily jobs CSV auto-export (settings-driven).
  ensureAutoExportScheduled();
  // WHY: Poll settings periodically so UI changes apply without a restart.
  autoExportRescanInterval = setInterval(ensureAutoExportScheduled, 5 * 60 * 1000);
  
  // Register IPC handlers
  registerIpcHandlers();
  registerCalendarHandlers();
  registerEmailHandlers();
  registerTodoHandlers();

  // Allow microphone capture for the in-app weather recorder; deny everything
  // else we don't use. WHY explicit: a future permission handler added for
  // another feature must not silently break getUserMedia.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === "media");
  });

  // Apply unattended-operation settings (launch at login, keep the host awake)
  // before the engine starts, so a machine that came up from a reboot is
  // already holding its power-save blocker by the time polling begins.
  //
  // WHY not awaited: registering the login item shells out to reg.exe. Blocking
  // the engine on that would delay ingest for no benefit — the result only
  // matters at the NEXT logon. Failures are logged inside.
  void applyStartupSettings(resolveStartupSettings(readSettings()));

  createWindow();
  createTray();

  // Create engine after app is ready (FtpPoller needs app.getPath)
  engine = new ProfileEngine();

  // Start release scheduler
  releaseScheduler.start();

  // Wire up the engine to IPC handlers
  setEngineRef({
    pause: () => engine?.pause(),
    resume: () => engine?.resume(),
    // WHY: Engine status is consumed by the renderer for Dashboard/monitoring.
    // If the engine is not initialized (should be rare), return a safe default.
    getStatus: () =>
      engine?.getStatus() || {
        running: false,
        paused: true,
        activeWatchers: 0,
        activePollers: 0,
        pollingCount: 0,
        queueLength: 0,
        processingCount: 0,
      },
    // WHY: Engine control + manual triggers are routed through engineHandlers.
    reloadProfile: (id) => engine?.reloadProfile(id),
    triggerScan: (id) => engine?.triggerScan(id) ?? Promise.resolve(0),
    triggerPromoScan: (id) => engine?.triggerPromoScan(id) ?? Promise.resolve(0),
    restartPromo: (id, airdate) =>
      engine?.restartPromo(id, airdate) ?? Promise.reject(new Error("The engine is not running.")),
    triggerPoll: (id) => engine?.triggerPoll(id) ?? Promise.resolve(),
    // Mission Control: forward snapshot methods so the IPC layer can expose them
    getRecentActivity: () => engine?.getRecentActivity() ?? [],
    getProfileActivityStatus: () => engine?.getProfileActivityStatus() ?? [],
  });

  // Handle profile CRUD via database
  setProfileEngineRef({
    updateProfile: (profile) => engine?.updateProfile(profile),
    removeProfile: (id) => engine?.removeProfile(id),
    reloadProfile: (id) => engine?.reloadProfile(id),
  });

  // Auto-start engine with all profiles from the database.
  // WHY: engine.start() loads profiles AND starts watchers/pollers/job queue.
  // Previously this was engine.resume() which only unpauses the job queue —
  // it does NOT load profiles or schedule FTP polling, so nothing would trigger.
  engine.start(allProfiles);

  // Start the updater last: it must never delay the engine coming up, and its
  // first check is deliberately a minute out so launch isn't competing with a
  // download. Safe to call in dev — it no-ops when not packaged.
  initUpdateService();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
