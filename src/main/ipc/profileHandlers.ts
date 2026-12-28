/**
 * Profile IPC Handlers - CRUD operations for show profiles.
 */
import { logger } from "../utils/logger";
import { ipcMain, dialog } from "electron";
import fs from "node:fs";
import type { IShowProfile } from "../../shared/types";
import {
  getAllProfiles,
  getActiveProfiles,
  getProfileById,
  saveProfile,
  deleteProfile,
  toggleProfileActive,
} from "../database";
import { createProfile } from "../database/repositories/profileRepo";
import { recalculatePendingReleaseTimes } from "../engine/release-scheduler";
import {
  serializeProfileBundle,
  parseProfileBundle,
  isValidProfileShape,
} from "../services/profileTransferService";

/**
 * Validates a profile object has required fields.
 * WHY re-export style: the structural check lives in profileTransferService so
 * save and import validate profiles identically.
 */
const isValidProfile = (profile: unknown): profile is IShowProfile =>
  isValidProfileShape(profile);

// Engine reference to notify on profile changes
let engineRef: {
  updateProfile: (profile: IShowProfile) => void;
  removeProfile: (id: number) => void;
  // WHY: Toggling active status requires watchers/pollers to be reloaded.
  reloadProfile: (id: number) => void;
} | null = null;

/**
 * Sets the engine reference for profile updates.
 */
export const setProfileEngineRef = (ref: typeof engineRef): void => {
  engineRef = ref;
};

/**
 * Registers all profile-related IPC handlers.
 */
export const registerProfileHandlers = (): void => {
  // Get all profiles
  ipcMain.handle("profiles:getAll", async () => {
    try {
      return { success: true, data: getAllProfiles() };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Get active profiles only
  ipcMain.handle("profiles:getActive", async () => {
    try {
      return { success: true, data: getActiveProfiles() };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Get single profile by ID
  ipcMain.handle("profiles:getById", async (_event, id: number) => {
    try {
      const profile = getProfileById(id);
      if (!profile) {
        return { success: false, error: "Profile not found" };
      }
      return { success: true, data: profile };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Save (create or update) a profile
  ipcMain.handle("profiles:save", async (_event, profile: unknown) => {
    try {
      if (!isValidProfile(profile)) {
        return { success: false, error: "Invalid profile data" };
      }
      const profileId = saveProfile(profile);
      // Notify engine to reload profile (update schedule/watchers)
      if (engineRef) {
        const updated = getProfileById(profileId);
        if (updated) {
          engineRef.updateProfile(updated);
          // WHY: When the user changes schedule settings (e.g. frequency from
          // "daily" to "weekly", or switches release strategy), any pending
          // queue entries still carry the OLD release_time. Recalculating here
          // ensures existing held files release at the correct time without
          // requiring a force re-download.
          recalculatePendingReleaseTimes(updated);
        }
      }
      return { success: true, data: { profileId } };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Delete a profile
  ipcMain.handle("profiles:delete", async (_event, id: number) => {
    try {
      const deleted = deleteProfile(id);
      if (!deleted) {
        return { success: false, error: "Profile not found" };
      }

      // Notify engine
      if (engineRef) {
        engineRef.removeProfile(id);
      }

      return { success: true };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Toggle profile active status
  ipcMain.handle("profiles:toggleActive", async (_event, id: number) => {
    try {
      const toggled = toggleProfileActive(id);
      if (!toggled) {
        return { success: false, error: "Profile not found" };
      }

      // Notify engine
      if (engineRef) {
        engineRef.reloadProfile(id);
      }

      // Notify engine
      if (engineRef) {
        const updated = getProfileById(id);
        if (updated) {
          engineRef.updateProfile(updated);
        }
      }

      return { success: true };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Export all profiles to a JSON bundle (Settings → Backup & Migration).
  ipcMain.handle("profiles:exportAll", async () => {
    try {
      const profiles = getAllProfiles();
      if (profiles.length === 0) {
        return { success: false, error: "There are no profiles to export." };
      }

      const datePart = new Date().toISOString().split("T")[0];
      const result = await dialog.showSaveDialog({
        title: "Export Profiles",
        defaultPath: `bridge-profiles-${datePart}.json`,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });

      // WHY: Cancelling the dialog is a normal outcome, not an error state.
      if (result.canceled || !result.filePath) {
        return { success: true, data: { cancelled: true, count: 0, filePath: null } };
      }

      fs.writeFileSync(result.filePath, serializeProfileBundle(profiles), "utf8");
      logger.info(`[Profiles] Exported ${profiles.length} profile(s) to ${result.filePath}`);
      return {
        success: true,
        data: { cancelled: false, count: profiles.length, filePath: result.filePath },
      };
    } catch (error) {
      logger.error("[Profiles] Export failed:", error);
      return { success: false, error: String(error) };
    }
  });

  // Import profiles from a JSON bundle. Create-only: existing profile names
  // are skipped so a re-import can never clobber configured shows.
  ipcMain.handle("profiles:importFromFile", async () => {
    try {
      const result = await dialog.showOpenDialog({
        title: "Import Profiles",
        filters: [{ name: "JSON", extensions: ["json"] }],
        properties: ["openFile"],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: true, data: { cancelled: true, imported: 0, skipped: [], errors: [] } };
      }

      const raw = fs.readFileSync(result.filePaths[0], "utf8");
      const { profiles, errors } = parseProfileBundle(raw);

      if (profiles.length === 0) {
        return {
          success: false,
          error: errors.join(" ") || "The file contains no importable profiles.",
        };
      }

      // WHY case-insensitive: profile names double as human identifiers in the
      // UI; "Morning Show" and "morning show" would be indistinguishable there.
      const existingNames = new Set(getAllProfiles().map((p) => p.name.trim().toLowerCase()));

      let imported = 0;
      const skipped: string[] = [];

      for (const profile of profiles) {
        if (existingNames.has(profile.name.trim().toLowerCase())) {
          skipped.push(profile.name);
          continue;
        }

        const newId = createProfile(profile);
        existingNames.add(profile.name.trim().toLowerCase());
        imported++;

        // Mirror profiles:save — the engine must pick up watchers/pollers for
        // the new profile without an app restart.
        if (engineRef) {
          const created = getProfileById(newId);
          if (created) {
            engineRef.updateProfile(created);
          }
        }
      }

      logger.info(
        `[Profiles] Import complete: ${imported} imported, ${skipped.length} skipped, ${errors.length} invalid`
      );
      return { success: true, data: { cancelled: false, imported, skipped, errors } };
    } catch (error) {
      logger.error("[Profiles] Import failed:", error);
      return { success: false, error: String(error) };
    }
  });

  // Legacy handler for backward compatibility
  ipcMain.handle("get-profiles", async () => {
    return getAllProfiles();
  });

  ipcMain.handle("save-profile", async (_event, profile: unknown) => {
    if (!isValidProfile(profile)) {
      return { success: false, error: "Invalid profile payload." };
    }
    const profileId = saveProfile(profile);
    // Legacy handler update
    if (engineRef) {
      const updated = getProfileById(profileId);
      if (updated) {
        engineRef.updateProfile(updated);
        recalculatePendingReleaseTimes(updated);
      }
    }
    return { success: true, profileId };
  });
};
