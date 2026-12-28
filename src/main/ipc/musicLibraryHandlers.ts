/**
 * Music Library IPC Handlers — track catalog + CSV import flow.
 *
 * Channel naming follows the project convention (`domain:action`) and the
 * { success, data, error } response envelope used by reportHandlers /
 * invoiceHandlers / jobHandlers.
 *
 * Two-phase import flow:
 *   1. musicLibrary:inspectCsv — parse + suggest mapping, no DB writes
 *   2. musicLibrary:importCsv  — apply confirmed mapping, bulk upsert
 *
 * The renderer drives the column-mapping UI between phases. See
 * src/main/services/musicLibrary/musicCsvImporter.ts for the rationale.
 */
import { logger } from "../utils/logger";
import { ipcMain } from "electron";
import {
  inspectCsv,
  importCsv,
  type ImportRequest,
} from "../services/musicLibrary/musicCsvImporter";
import {
  listTracks,
  countTracks,
  getTrackByCartId,
  deleteAllTracks,
  listMappings,
  deleteMapping,
} from "../database/repositories/musicTrackRepo";

export const registerMusicLibraryHandlers = (): void => {
  // ─── Tracks ────────────────────────────────────────────────────────────────

  ipcMain.handle(
    "musicLibrary:listTracks",
    async (_event, limit?: number, offset?: number) => {
      try {
        const tracks = listTracks(limit ?? 500, offset ?? 0);
        return { success: true, data: tracks };
      } catch (error) {
        logger.error("[MusicLibrary] listTracks failed:", error);
        return { success: false, error: String(error) };
      }
    }
  );

  ipcMain.handle("musicLibrary:countTracks", async () => {
    try {
      return { success: true, data: countTracks() };
    } catch (error) {
      logger.error("[MusicLibrary] countTracks failed:", error);
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle(
    "musicLibrary:getTrack",
    async (_event, cartId: string) => {
      try {
        return { success: true, data: getTrackByCartId(cartId) };
      } catch (error) {
        logger.error("[MusicLibrary] getTrack failed:", error);
        return { success: false, error: String(error) };
      }
    }
  );

  ipcMain.handle("musicLibrary:deleteAllTracks", async () => {
    try {
      const removed = deleteAllTracks();
      return { success: true, data: removed };
    } catch (error) {
      logger.error("[MusicLibrary] deleteAllTracks failed:", error);
      return { success: false, error: String(error) };
    }
  });

  // ─── Import (two-phase) ────────────────────────────────────────────────────

  ipcMain.handle(
    "musicLibrary:inspectCsv",
    async (_event, filePath: string) => {
      try {
        return { success: true, data: inspectCsv(filePath) };
      } catch (error) {
        logger.error("[MusicLibrary] inspectCsv failed:", error);
        return { success: false, error: String(error) };
      }
    }
  );

  ipcMain.handle(
    "musicLibrary:importCsv",
    async (_event, request: ImportRequest) => {
      try {
        return { success: true, data: importCsv(request) };
      } catch (error) {
        logger.error("[MusicLibrary] importCsv failed:", error);
        return { success: false, error: String(error) };
      }
    }
  );

  // ─── Mappings ──────────────────────────────────────────────────────────────

  ipcMain.handle("musicLibrary:listMappings", async () => {
    try {
      return { success: true, data: listMappings() };
    } catch (error) {
      logger.error("[MusicLibrary] listMappings failed:", error);
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle(
    "musicLibrary:deleteMapping",
    async (_event, id: number) => {
      try {
        return { success: true, data: deleteMapping(id) };
      } catch (error) {
        logger.error("[MusicLibrary] deleteMapping failed:", error);
        return { success: false, error: String(error) };
      }
    }
  );
};
