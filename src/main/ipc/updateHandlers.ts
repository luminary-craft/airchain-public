/**
 * IPC for the auto-updater: status, manual check, manual install, and the
 * install-window settings.
 */
import { ipcMain } from "electron";
import { logger } from "../utils/logger";
import { readSettings, writeSettings } from "../utils/settingsFile";
import {
  getUpdateStatus,
  checkForUpdatesNow,
  installUpdateNow,
} from "../services/updateService";
import { UPDATE_KEYS, resolveUpdateSettings } from "../services/updateWindow";

export const registerUpdateHandlers = (): void => {
  /** Current updater state plus the configured install window. */
  ipcMain.handle("updates:getStatus", async () => {
    try {
      return {
        success: true,
        data: { ...getUpdateStatus(), settings: resolveUpdateSettings(readSettings()) },
      };
    } catch (error) {
      logger.error("[Updater] getStatus failed:", error);
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle("updates:checkNow", async () => {
    try {
      return { success: true, data: await checkForUpdatesNow() };
    } catch (error) {
      logger.error("[Updater] checkNow failed:", error);
      return { success: false, error: String(error) };
    }
  });

  /**
   * Install immediately, bypassing the quiet window.
   *
   * Note this quits the app on success, so the renderer will not receive a
   * meaningful response — the window closes underneath it.
   */
  ipcMain.handle("updates:installNow", async () => {
    try {
      const result = installUpdateNow();
      return result.ok
        ? { success: true, data: null }
        : { success: false, error: result.error };
    } catch (error) {
      logger.error("[Updater] installNow failed:", error);
      return { success: false, error: String(error) };
    }
  });

  /**
   * Persists updater settings.
   *
   * WHY a restart is required for these to take effect: the check/install
   * timers are wired once at startup against the values read then. Rather than
   * rebuild the schedule live, the UI says so plainly.
   */
  ipcMain.handle(
    "updates:setSettings",
    async (
      _event,
      patch: { enabled?: boolean; quietStartHour?: number; quietEndHour?: number }
    ) => {
      try {
        const toWrite: Record<string, unknown> = {};
        if (typeof patch.enabled === "boolean") toWrite[UPDATE_KEYS.enabled] = patch.enabled;
        if (typeof patch.quietStartHour === "number") {
          toWrite[UPDATE_KEYS.quietStartHour] = patch.quietStartHour;
        }
        if (typeof patch.quietEndHour === "number") {
          toWrite[UPDATE_KEYS.quietEndHour] = patch.quietEndHour;
        }

        if (Object.keys(toWrite).length === 0) {
          return { success: false, error: "No valid settings supplied" };
        }
        if (!writeSettings(toWrite)) {
          return { success: false, error: "Failed to write settings.json" };
        }

        return { success: true, data: resolveUpdateSettings(readSettings()) };
      } catch (error) {
        logger.error("[Updater] setSettings failed:", error);
        return { success: false, error: String(error) };
      }
    }
  );
};
