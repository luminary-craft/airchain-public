/**
 * IPC for unattended-operation settings (launch at login, prevent sleep).
 *
 * Both flags persist to settings.json AND are applied to the OS immediately,
 * so the checkbox in Settings reflects reality rather than an intent that only
 * takes effect on the next restart.
 */
import { ipcMain } from "electron";
import { logger } from "../utils/logger";
import { readSettings, writeSettings } from "../utils/settingsFile";
import {
  STARTUP_KEYS,
  applyOpenAtLogin,
  applyPreventSleep,
  isOpenAtLoginActive,
  resolveStartupSettings,
} from "../services/startupService";

export const registerStartupHandlers = (): void => {
  /**
   * Current startup configuration.
   *
   * `openAtLoginActive` is the OS's answer rather than ours — if the registry
   * entry was removed by policy, an IT cleanup, or another tool, the UI must
   * show that instead of cheerfully reporting the stored setting.
   */
  ipcMain.handle("startup:get", async () => {
    try {
      const settings = resolveStartupSettings(readSettings());
      return {
        success: true,
        data: { ...settings, openAtLoginActive: await isOpenAtLoginActive() },
      };
    } catch (error) {
      logger.error("[Startup] Failed to read startup settings:", error);
      return { success: false, error: String(error) };
    }
  });

  /**
   * Persists and applies one flag.
   *
   * Applying first would leave settings.json disagreeing with the OS if the
   * write failed, so persist first and report the applied state back.
   */
  ipcMain.handle(
    "startup:set",
    async (_event, key: "openAtLogin" | "preventSleep", enabled: boolean) => {
      try {
        if (key !== "openAtLogin" && key !== "preventSleep") {
          return { success: false, error: `Unknown startup key: ${String(key)}` };
        }
        const value = Boolean(enabled);

        if (!writeSettings({ [STARTUP_KEYS[key]]: value })) {
          return { success: false, error: "Failed to write settings.json" };
        }

        if (key === "openAtLogin") {
          await applyOpenAtLogin(value);
        } else {
          applyPreventSleep(value);
        }

        const settings = resolveStartupSettings(readSettings());
        return {
          success: true,
          data: { ...settings, openAtLoginActive: await isOpenAtLoginActive() },
        };
      } catch (error) {
        logger.error("[Startup] Failed to set startup setting:", error);
        return { success: false, error: String(error) };
      }
    }
  );
};
