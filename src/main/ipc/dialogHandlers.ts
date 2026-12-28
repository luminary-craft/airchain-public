/**
 * Dialog IPC Handlers - Native file/folder dialogs.
 */
import { logger } from "../utils/logger";
import { app, dialog, ipcMain, shell } from "electron";
import * as fs from "fs";
import * as path from "path";
import { PromoTagService } from "../services/promoTagService";
import { getConnection } from "../database/connection";
import { encryptSecret } from "../utils/secretStore";

/**
 * Registers all dialog-related IPC handlers.
 */
// Singleton — no shared state, just caches the ffmpeg path resolution done in the constructor.
const promoTagSvc = new PromoTagService();

export const registerDialogHandlers = (): void => {
  // Open file dialog (single file)
  ipcMain.handle(
    "dialog:openFile",
    async (
      _event,
      options?: {
        title?: string;
        filters?: { name: string; extensions: string[] }[];
      }
    ) => {
      try {
        const result = await dialog.showOpenDialog({
          title: options?.title ?? "Select File",
          properties: ["openFile"],
          filters: options?.filters,
        });

        if (result.canceled || result.filePaths.length === 0) {
          return { success: true, data: null };
        }
        return { success: true, data: result.filePaths[0] };
      } catch (error) {
        return { success: false, error: String(error) };
      }
    }
  );

  // Open file dialog (multiple files)
  ipcMain.handle(
    "dialog:openFiles",
    async (
      _event,
      options?: {
        title?: string;
        filters?: { name: string; extensions: string[] }[];
      }
    ) => {
      try {
        const result = await dialog.showOpenDialog({
          title: options?.title ?? "Select Files",
          properties: ["openFile", "multiSelections"],
          filters: options?.filters,
        });

        if (result.canceled) {
          return { success: true, data: [] };
        }
        return { success: true, data: result.filePaths };
      } catch (error) {
        return { success: false, error: String(error) };
      }
    }
  );

  // Open folder dialog
  ipcMain.handle(
    "dialog:openFolder",
    async (
      _event,
      options?: {
        title?: string;
      }
    ) => {
      try {
        const result = await dialog.showOpenDialog({
          title: options?.title ?? "Select Folder",
          properties: ["openDirectory"],
        });

        if (result.canceled || result.filePaths.length === 0) {
          return { success: true, data: null };
        }
        return { success: true, data: result.filePaths[0] };
      } catch (error) {
        return { success: false, error: String(error) };
      }
    }
  );

  // Save file dialog
  ipcMain.handle(
    "dialog:saveFile",
    async (
      _event,
      options?: {
        title?: string;
        defaultPath?: string;
        filters?: { name: string; extensions: string[] }[];
      }
    ) => {
      try {
        const result = await dialog.showSaveDialog({
          title: options?.title ?? "Save File",
          defaultPath: options?.defaultPath,
          filters: options?.filters,
        });

        if (result.canceled || !result.filePath) {
          return { success: true, data: null };
        }
        return { success: true, data: result.filePath };
      } catch (error) {
        return { success: false, error: String(error) };
      }
    }
  );

  // Show message box
  ipcMain.handle(
    "dialog:showMessage",
    async (
      _event,
      options: {
        type?: "none" | "info" | "error" | "question" | "warning";
        title?: string;
        message: string;
        detail?: string;
        buttons?: string[];
      }
    ) => {
      try {
        const result = await dialog.showMessageBox({
          type: options.type ?? "info",
          title: options.title,
          message: options.message,
          detail: options.detail,
          buttons: options.buttons ?? ["OK"],
        });
        return { success: true, data: result.response };
      } catch (error) {
        return { success: false, error: String(error) };
      }
    }
  );

  // Open path in file explorer
  ipcMain.handle("shell:showInFolder", async (_event, path: string) => {
    try {
      shell.showItemInFolder(path);
      return { success: true };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Open URL in default browser
  ipcMain.handle("shell:openExternal", async (_event, url: string) => {
    try {
      await shell.openExternal(url);
      return { success: true };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Legacy handler for backward compatibility
  ipcMain.handle("dialog:open-file", async () => {
    const result = await dialog.showOpenDialog({ properties: ["openFile"] });
    return result.canceled ? null : result.filePaths[0];
  });

  // Helper to read audio file for renderer (bypassing Electron sandbox file:// restrictions)
  ipcMain.handle("fs:readAudioFile", async (_, filePath: string) => {
    try {
      if (!fs.existsSync(filePath)) {
        throw new Error(`File not found: ${filePath}`);
      }
      const buffer = fs.readFileSync(filePath);
      // Derive MIME type from extension so the renderer can create a correctly-typed Blob.
      // WHY not hardcode audio/mpeg: WAV files passed to WaveSurfer as audio/mpeg may fail
      // to decode in Chromium's Web Audio API — the MIME type must match the actual codec.
      const ext = path.extname(filePath).toLowerCase();
      const mimeMap: Record<string, string> = {
        ".wav":  "audio/wav",
        ".mp3":  "audio/mpeg",
        ".mp2":  "audio/mpeg",
        ".m4a":  "audio/mp4",
        ".aac":  "audio/aac",
        ".flac": "audio/flac",
        ".ogg":  "audio/ogg",
        ".aiff": "audio/aiff",
        ".aif":  "audio/aiff",
      };
      const mimeType = mimeMap[ext] ?? "audio/octet-stream";
      return {
        success: true,
        data: { data: buffer.toString("base64"), mimeType },
      };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  // Non-destructive preview mix: runs the promo+tag FFmpeg mix to a temp file,
  // returns it as base64 (same shape as fs:readAudioFile), then cleans up.
  // WHY base64 response: keeps the temp lifecycle in main — renderer never holds a file path.
  ipcMain.handle(
    "promo:previewMix",
    async (
      _,
      promoPath: string,
      tagPath: string,
      insertionSec: number,
      mixingConfig: {
        duckLevelDb: number;
        duckAttackMs: number;
        duckReleaseMs: number;
        tagGainDb: number;
      }
    ) => {
      const tempOut = path.join(
        app.getPath("temp"),
        `promo_preview_${Date.now()}.wav`
      );
      try {
        // Build the minimal PromoTagMixConfig shape that mixTagIntoPromo needs.
        // Detection is not used by previewMix — insertionSec is already the final point.
        const config = {
          enabled: true,
          tagFile: tagPath,
          detection: {
            method: "manual" as const,
            silenceThresholdDb: -35,
            silenceMinDurationSec: 0.5,
            insertionDelaySec: 0,
            manualCueSec: insertionSec,
          },
          mixing: mixingConfig,
        };

        const ok = await promoTagSvc.previewMix(promoPath, tagPath, tempOut, insertionSec, config);
        if (!ok) return { success: false, error: "Preview mix failed — check ffmpeg logs" };

        const buffer = fs.readFileSync(tempOut);
        return {
          success: true,
          data: { data: buffer.toString("base64"), mimeType: "audio/wav" },
        };
      } catch (err) {
        return {
          success: false,
          error: err instanceof Error ? err.message : String(err),
        };
      } finally {
        // Always clean up the temp file — even on success (renderer already has base64)
        try { if (fs.existsSync(tempOut)) fs.unlinkSync(tempOut); } catch { /* best-effort */ }
      }
    }
  );

  // List files in a local directory
  ipcMain.handle("fs:listDirectory", async (_, dirPath: string) => {
    try {
      if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
        return { success: false, error: "Directory not found" };
      }

      const files = fs.readdirSync(dirPath);
      // Filter for audio files only for better UX in pattern matching
      const audioExtensions = [
        ".mp3",
        ".wav",
        ".mp2",
        ".flac",
        ".aac",
        ".m4a",
        ".ogg",
        ".wma",
      ];
      const filtered = files.filter((file) => {
        const stats = fs.statSync(path.join(dirPath, file));
        if (stats.isDirectory()) return false;
        return audioExtensions.some((ext) => file.toLowerCase().endsWith(ext));
      });

      return { success: true, data: filtered };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  // Settings storage - persists to JSON file in app data directory
  const settingsPath = path.join(app.getPath("userData"), "settings.json");

  const loadSettings = (): Record<string, unknown> => {
    try {
      if (fs.existsSync(settingsPath)) {
        return JSON.parse(fs.readFileSync(settingsPath, "utf-8"));
      }
    } catch (e) {
      logger.error("[Settings] Failed to load:", e);
    }
    return {};
  };

  const saveSettings = (settings: Record<string, unknown>): void => {
    try {
      fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
    } catch (e) {
      logger.error("[Settings] Failed to save:", e);
    }
  };

  /**
   * Returns the effective holding directory.
   *
   * WHY: We want a safe default under userData, while allowing power users
   * to override it (e.g. a visible folder or shared drive).
   */
  const getHoldingDirectory = (): { dir: string; isOverride: boolean } => {
    const defaultDir = path.join(app.getPath("userData"), "holding");
    let dir = defaultDir;
    let isOverride = false;

    try {
      const settings = loadSettings();
      const override = settings["holding.dirOverride"];
      if (typeof override === "string" && override.trim().length > 0) {
        dir = override;
        isOverride = true;
      }
    } catch (error) {
      // WHY: Holding directory should never break the app; default is always valid.
      logger.warn("[Holding] Failed to read holding.dirOverride from settings:", error);
    }

    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    } catch (error) {
      // WHY: If an override path is invalid/uncreatable, fall back to the default.
      logger.warn("[Holding] Failed to create holding directory, falling back to default:", error);
      dir = defaultDir;
      isOverride = false;
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }

    return { dir, isOverride };
  };

  /**
   * Ensures a path is inside the holding directory (prevents arbitrary file deletion).
   */
  const isPathInsideHoldingDir = (holdingDir: string, candidatePath: string): boolean => {
    try {
      const base = path.resolve(holdingDir);
      const target = path.resolve(candidatePath);

      // WHY: Force a trailing separator so "C:\\holding2" doesn't match "C:\\holding".
      const baseWithSep = base.endsWith(path.sep) ? base : `${base}${path.sep}`;
      return target.startsWith(baseWithSep);
    } catch {
      return false;
    }
  };

  // =============================
  // Holding directory operations
  // =============================

  /** Get holding directory path (effective + whether it is overridden) */
  ipcMain.handle("holding:getDirectory", async () => {
    try {
      const { dir, isOverride } = getHoldingDirectory();
      return { success: true, data: { path: dir, isOverride } };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  /** Open holding directory in system file explorer */
  ipcMain.handle("holding:openDirectory", async () => {
    try {
      const { dir } = getHoldingDirectory();
      await shell.openPath(dir);
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  /**
   * List holding directory files (non-recursive).
   */
  ipcMain.handle("holding:listFiles", async () => {
    try {
      const { dir } = getHoldingDirectory();
      const entries = fs.readdirSync(dir);
      const files = entries
        .map((name) => {
          const fullPath = path.join(dir, name);
          try {
            const stat = fs.statSync(fullPath);
            if (!stat.isFile()) return null;
            return {
              name,
              path: fullPath,
              sizeBytes: stat.size,
              mtimeMs: stat.mtimeMs,
            };
          } catch {
            return null;
          }
        })
        .filter(Boolean);

      return { success: true, data: files };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  /**
   * Deletes the provided absolute file paths from the holding directory.
   *
   * WHY: We only delete files inside the holding folder to avoid destructive mistakes.
   * Also cleans up corresponding database entries from release_queue.
   */
  ipcMain.handle("holding:deleteFiles", async (_event, filePaths: string[]) => {
    try {
      const { dir } = getHoldingDirectory();
      const deleted: string[] = [];
      const skipped: Array<{ path: string; reason: string }> = [];

      for (const candidate of filePaths || []) {
        if (typeof candidate !== "string" || candidate.trim().length === 0) {
          skipped.push({ path: String(candidate), reason: "Invalid path" });
          continue;
        }

        if (!isPathInsideHoldingDir(dir, candidate)) {
          skipped.push({ path: candidate, reason: "Not inside holding directory" });
          continue;
        }

        if (!fs.existsSync(candidate)) {
          skipped.push({ path: candidate, reason: "File not found" });
          continue;
        }

        const stat = fs.statSync(candidate);
        if (!stat.isFile()) {
          skipped.push({ path: candidate, reason: "Not a file" });
          continue;
        }

        fs.unlinkSync(candidate);
        deleted.push(candidate);
      }

      // Clean up database entries for deleted files
      if (deleted.length > 0) {
        try {
          const db = getConnection();
          for (const filePath of deleted) {
            const filename = path.basename(filePath);
            const baseName = path.basename(filePath, path.extname(filePath));

            // WHY only delete non-terminal release_queue entries: released/confirmed items
            // are calendar history. Deleting them removes the day's status from the
            // calendar view. Only remove pending/scheduled items whose file no longer exists.
            db.prepare(
              `DELETE FROM release_queue
               WHERE (file_path = ? OR file_path LIKE ?)
                 AND status NOT IN ('released', 'confirmed')`
            ).run(filePath, `%${filename}`);

            // Clear file_path on released/confirmed entries so orphan cleanup
            // doesn't flag them, but preserve the record for calendar history.
            db.prepare(
              `UPDATE release_queue SET file_path = ''
               WHERE (file_path = ? OR file_path LIKE ?)
                 AND status IN ('released', 'confirmed')`
            ).run(filePath, `%${filename}`);

            // Delete from jobs (recent jobs history)
            db.prepare("DELETE FROM jobs WHERE filename LIKE ?").run(`${baseName}.%`);
            db.prepare("DELETE FROM jobs WHERE filename LIKE ?").run(`%${baseName}.%`);
          }
        } catch (dbErr) {
          logger.error("Failed to clean up database entries:", dbErr);
        }
      }

      return { success: true, data: { deleted, skipped } };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  /**
   * Deletes holding files older than the provided day threshold.
   * Preserves released/confirmed release_queue entries for calendar history.
   */
  ipcMain.handle("holding:deleteOlderThanDays", async (_event, days: number) => {
    try {
      const parsedDays = Number(days);
      if (!Number.isFinite(parsedDays) || parsedDays < 0) {
        return { success: false, error: "Days must be a non-negative number" };
      }

      const { dir } = getHoldingDirectory();
      const cutoffMs = Date.now() - parsedDays * 24 * 60 * 60 * 1000;

      const entries = fs.readdirSync(dir);
      const toDelete: string[] = [];

      for (const name of entries) {
        const fullPath = path.join(dir, name);
        try {
          const stat = fs.statSync(fullPath);
          if (!stat.isFile()) continue;
          if (stat.mtimeMs < cutoffMs) toDelete.push(fullPath);
        } catch {
          // Ignore unreadable entries.
        }
      }

      const deleted: string[] = [];
      const skipped: Array<{ path: string; reason: string }> = [];

      for (const p of toDelete) {
        try {
          if (!isPathInsideHoldingDir(dir, p)) {
            skipped.push({ path: p, reason: "Not inside holding directory" });
            continue;
          }
          fs.unlinkSync(p);
          deleted.push(p);
        } catch (e) {
          skipped.push({ path: p, reason: e instanceof Error ? e.message : String(e) });
        }
      }

      // Clean up database entries for deleted files (same logic as deleteFiles)
      if (deleted.length > 0) {
        try {
          const db = getConnection();
          for (const filePath of deleted) {
            const filename = path.basename(filePath);
            const baseName = path.basename(filePath, path.extname(filePath));

            // Preserve released/confirmed entries for calendar history
            db.prepare(
              `DELETE FROM release_queue
               WHERE (file_path = ? OR file_path LIKE ?)
                 AND status NOT IN ('released', 'confirmed')`
            ).run(filePath, `%${filename}`);

            db.prepare(
              `UPDATE release_queue SET file_path = ''
               WHERE (file_path = ? OR file_path LIKE ?)
                 AND status IN ('released', 'confirmed')`
            ).run(filePath, `%${filename}`);

            db.prepare("DELETE FROM jobs WHERE filename LIKE ?").run(`${baseName}.%`);
            db.prepare("DELETE FROM jobs WHERE filename LIKE ?").run(`%${baseName}.%`);
          }
        } catch (dbErr) {
          logger.error("Failed to clean up database entries:", dbErr);
        }
      }

      return { success: true, data: { deleted, skipped } };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  /**
   * Cleans up orphaned database entries (calendar/jobs) that no longer have
   * corresponding files in the holding directory.
   *
   * WHY: During development or manual file management, database entries can
   * become stale. This provides a way to sync the database with actual files.
   */
  ipcMain.handle("holding:cleanupOrphans", async () => {
    try {
      const { dir } = getHoldingDirectory();
      const db = getConnection();

      // Get all files currently in holding directory
      const holdingFiles = new Set<string>();
      try {
        const entries = fs.readdirSync(dir);
        for (const name of entries) {
          const fullPath = path.join(dir, name);
          try {
            const stat = fs.statSync(fullPath);
            if (stat.isFile()) {
              holdingFiles.add(fullPath);
              holdingFiles.add(name); // Also add just the filename
            }
          } catch {
            // Ignore unreadable entries
          }
        }
      } catch {
        // Holding dir might not exist yet
      }

      let releaseQueueDeleted = 0;
      let jobsDeleted = 0;

      // Clean up release_queue entries with non-existent files.
      // WHY exclude released/confirmed: these are calendar history and should be
      // preserved even after the holding file is pruned. Their file_path may be
      // empty (cleared during pruning) or point to a deleted file — both are expected.
      const releaseQueueRows = db
        .prepare(
          `SELECT id, file_path FROM release_queue
           WHERE status NOT IN ('released', 'confirmed')`
        )
        .all() as Array<{ id: number; file_path: string }>;

      for (const row of releaseQueueRows) {
        const filePath = row.file_path;
        if (!filePath) {
          // Empty file_path on non-terminal status = orphan, safe to delete
          db.prepare("DELETE FROM release_queue WHERE id = ?").run(row.id);
          releaseQueueDeleted++;
          continue;
        }
        const filename = path.basename(filePath);

        // Check if file exists (either full path or just in holding)
        const exists =
          holdingFiles.has(filePath) ||
          holdingFiles.has(filename) ||
          fs.existsSync(filePath);

        if (!exists) {
          db.prepare("DELETE FROM release_queue WHERE id = ?").run(row.id);
          releaseQueueDeleted++;
        }
      }

      // Clean up jobs entries with non-existent files
      // Jobs store just the input filename, so we check if a matching file exists
      const jobRows = db
        .prepare("SELECT id, filename FROM jobs")
        .all() as Array<{ id: number; filename: string }>;

      for (const row of jobRows) {
        const filename = row.filename;
        const baseName = path.basename(filename, path.extname(filename));

        // Check if any file with this base name exists in holding
        const hasMatchingFile = Array.from(holdingFiles).some((f) => {
          const fBase = path.basename(f, path.extname(f));
          return fBase === baseName;
        });

        // Also check if the original file path still exists
        const originalExists = fs.existsSync(filename);

        if (!hasMatchingFile && !originalExists) {
          db.prepare("DELETE FROM jobs WHERE id = ?").run(row.id);
          jobsDeleted++;
        }
      }

      logger.info(
        `[Holding] Orphan cleanup: removed ${releaseQueueDeleted} calendar entries, ${jobsDeleted} job entries`
      );

      return {
        success: true,
        data: {
          releaseQueueDeleted,
          jobsDeleted,
        },
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  // WHY: settings keys holding secrets must be encrypted at rest and must
  // never have their values written to the log file.
  const SECRET_SETTING_KEYS = new Set(["email.smtp.password"]);

  // Get a setting value
  ipcMain.handle("settings:get", async (_, key: string) => {
    try {
      const settings = loadSettings();
      const isSecret = SECRET_SETTING_KEYS.has(key);
      logger.info("[Settings] Get", key, "=", isSecret ? "<redacted>" : settings[key]);
      return { success: true, data: settings[key] ?? null };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  // Set a setting value
  ipcMain.handle("settings:set", async (_, key: string, value: unknown) => {
    try {
      const settings = loadSettings();
      const isSecret = SECRET_SETTING_KEYS.has(key);
      // WHY: email:saveConfig is the normal write path for the SMTP password,
      // but this generic path must apply the same encryption in case any
      // renderer code writes the key directly.
      settings[key] = isSecret && typeof value === "string" ? encryptSecret(value) : value;
      saveSettings(settings);
      logger.info("[Settings] Set", key, "=", isSecret ? "<redacted>" : value);
      return { success: true };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });
};
