/**
 * Startup / unattended-operation behaviour.
 *
 * Two things stand between this app and "runs continually on a machine nobody
 * is sitting at":
 *
 *   1. Nothing relaunches it after a reboot. Windows Update restarts the box at
 *      3am and the engine is simply gone — no polling, no releases, no alert.
 *   2. Nothing stops the machine sleeping. A sleeping host stops polling FTP
 *      and stops firing scheduled releases until someone wakes it.
 *
 * Both are opt-in settings rather than defaults: silently registering a login
 * item on an existing workstation the first time it updates would be a
 * surprising change of behaviour. Enabling them is an explicit step
 * when setting up a dedicated machine.
 */
import { app, powerSaveBlocker } from "electron";
import { logger } from "../utils/logger";
import {
  buildRunCommand,
  deleteRunValue,
  isRunCommandFor,
  readRunValue,
  writeRunValue,
} from "./windowsAutoStart";

/** settings.json keys. Namespaced so they group in the file. */
export const STARTUP_KEYS = {
  openAtLogin: "startup.openAtLogin",
  preventSleep: "startup.preventSleep",
} as const;

/**
 * Command-line arguments the login item is registered with.
 *
 * WHY a shared constant, used for BOTH set and get: on Windows,
 * `getLoginItemSettings()` compares the stored command line against
 * `process.execPath` plus an `args` array that DEFAULTS TO EMPTY. Registering
 * with ["--hidden"] and reading back without it never matches, so the app
 * reported launch-at-login as OFF while the registry entry was present and
 * working. Letting the two sides drift is the whole bug, so there is one list.
 *
 * `--hidden` itself is honoured in main/index.ts's ready-to-show handler: an
 * unattended boot comes up in the tray instead of stealing focus.
 */
export const LOGIN_ITEM_ARGS: readonly string[] = ["--hidden"];

export interface StartupSettings {
  /** Launch Airchain when the Windows user logs in. */
  openAtLogin: boolean;
  /** Hold a powerSaveBlocker so the host doesn't suspend the engine. */
  preventSleep: boolean;
}

/**
 * Coerces raw settings.json values into usable booleans.
 *
 * WHY tolerant coercion: settings.json is a plain hand-editable file and has
 * been written by several code paths over time, so a value may arrive as the
 * string "true" rather than a boolean. Anything unrecognised resolves to false
 * — a startup flag must never throw during boot, and "off" is the safe default.
 */
export function resolveStartupSettings(raw: Record<string, unknown>): StartupSettings {
  const asBool = (value: unknown): boolean => {
    if (typeof value === "boolean") return value;
    if (typeof value === "string") return value.toLowerCase() === "true";
    return false;
  };

  return {
    openAtLogin: asBool(raw[STARTUP_KEYS.openAtLogin]),
    preventSleep: asBool(raw[STARTUP_KEYS.preventSleep]),
  };
}

/**
 * Whether this build should touch the OS login item.
 *
 * WHY packaged-only: in development the executable is electron.exe inside
 * node_modules. Registering that as a login item would launch a broken shell on
 * every boot and keep doing so after the checkout moves or is deleted.
 */
export function shouldManageLoginItem(isPackaged: boolean): boolean {
  return isPackaged;
}

/** Live blocker id, or null when no blocker is held. */
let blockerId: number | null = null;

/**
 * Starts or stops the power-save blocker to match `enabled`.
 *
 * Uses "prevent-app-suspension" rather than "prevent-display-sleep": the engine
 * needs to keep running, but there is no reason to keep a monitor lit on a rack
 * machine.
 */
export function applyPreventSleep(enabled: boolean): void {
  try {
    if (enabled) {
      // Already holding a live blocker — nothing to do.
      if (blockerId !== null && powerSaveBlocker.isStarted(blockerId)) return;
      blockerId = powerSaveBlocker.start("prevent-app-suspension");
      logger.info("[Startup] Sleep prevention ON (powerSaveBlocker id", blockerId, ")");
      return;
    }

    if (blockerId !== null && powerSaveBlocker.isStarted(blockerId)) {
      powerSaveBlocker.stop(blockerId);
      logger.info("[Startup] Sleep prevention OFF");
    }
    blockerId = null;
  } catch (error) {
    // WHY swallow: failing to hold a blocker must never prevent the app from
    // starting. Worst case the machine sleeps and the operator sees the gap.
    logger.error("[Startup] Failed to apply sleep prevention:", error);
  }
}

/**
 * Registers or clears the Windows login item to match `enabled`.
 *
 * @returns true when the OS was actually asked to change, false when skipped
 *          (unpackaged build) or the call failed.
 */
export async function applyOpenAtLogin(enabled: boolean): Promise<boolean> {
  if (!shouldManageLoginItem(app.isPackaged)) {
    logger.info("[Startup] Skipping login-item change — not a packaged build");
    return false;
  }

  try {
    if (!enabled) {
      await deleteRunValue();
      logger.info("[Startup] Launch at login DISABLED");
      return true;
    }

    const command = buildRunCommand(process.execPath, LOGIN_ITEM_ARGS);
    await writeRunValue(command);

    // WHY read back: this is the exact thing that failed silently before —
    // a registered entry Windows would not act on. Logging what is actually
    // stored makes a future failure diagnosable from main.log alone.
    const stored = await readRunValue();
    logger.info(`[Startup] Launch at login ENABLED — Run value: ${stored ?? "(unreadable)"}`);
    return true;
  } catch (error) {
    logger.error("[Startup] Failed to set login item:", error);
    return false;
  }
}

/**
 * Reads the real registry state, for showing actual state in the UI rather
 * than only what settings.json claims.
 */
export async function isOpenAtLoginActive(): Promise<boolean> {
  try {
    return isRunCommandFor(await readRunValue(), process.execPath);
  } catch {
    return false;
  }
}

/** Applies both flags. Call once after the app is ready. */
export async function applyStartupSettings(settings: StartupSettings): Promise<void> {
  await applyOpenAtLogin(settings.openAtLogin);
  applyPreventSleep(settings.preventSleep);
}
