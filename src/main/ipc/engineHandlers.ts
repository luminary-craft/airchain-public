/**
 * Engine IPC Handlers - Control the processing engine from the UI.
 */
import { logger } from "../utils/logger";
import fs from "node:fs";
import path from "node:path";
import { ipcMain } from "electron";
import { getConnection } from "../database/connection";
import {
  deleteHistoryByFilename,
  deleteHistoryByProfileId,
  deleteHistoryBySourceType,
} from "../database/repositories/historyRepo";
import { getProfileById } from "../database/repositories/profileRepo";
import { extractAirdate, parseFilenameTokens } from "../engine/fileTokenUtils";
import { retriggerIngest } from "../engine/retrigger";
import { filterHistoryByAirdate } from "./dayDiagnostics";
import { getFileDateShiftDays, shiftIsoDate } from "../../shared/scheduleUtils";

// Engine state - will be connected to ProfileEngine instance
let enginePaused = false;

// Tracks in-flight forceRedownload requests per profile so a double-click
// can't clear download_history mid-poll and stomp on the running job's state.
// Cleared in the handler's finally block. Cross-profile is fine — each profile
// has its own entry — but same-profile reentry is rejected with a clear error.
const forceRedownloadInFlight = new Set<number>();

interface EngineStatus {
  running: boolean;
  paused: boolean;
  activeWatchers: number;
  activePollers: number;
  pollingCount: number;
  queueLength: number;
  processingCount: number;
}

// Placeholder for engine reference (set by main process)
let engineRef: {
  pause: () => void;
  resume: () => void;
  getStatus: () => EngineStatus;
  reloadProfile: (id: number) => void;
  triggerScan: (id: number) => Promise<number>;
  triggerPromoScan: (id: number) => Promise<number>;
  restartPromo: (id: number, airdate: string) => Promise<{ from: "folder" | "server"; filename: string }>;
  triggerPoll: (id: number) => Promise<void>;
  // Mission Control additions
  getRecentActivity: () => import("../../shared/types").ActivityEvent[];
  getProfileActivityStatus: () => import("../../shared/types").ProfileActivityStatus[];
} | null = null;

/**
 * Sets the engine reference for IPC handlers to control.
 */
export const setEngineRef = (engine: typeof engineRef): void => {
  engineRef = engine;
};

/**
 * Registers all engine-related IPC handlers.
 */
export const registerEngineHandlers = (): void => {
  // Get engine status
  ipcMain.handle("engine:getStatus", async () => {
    try {
      if (engineRef) {
        return { success: true, data: engineRef.getStatus() };
      }
      // Return default status if engine not initialized
      return {
        success: true,
        data: {
          running: true,
          paused: enginePaused,
          activeWatchers: 0,
          activePollers: 0,
          pollingCount: 0,
          queueLength: 0,
          processingCount: 0,
        } as EngineStatus,
      };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Get recent engine activity for MissionControl's ticker
  ipcMain.handle("engine:getRecentActivity", async () => {
    try {
      if (engineRef) {
        return { success: true, data: engineRef.getRecentActivity() };
      }
      return { success: true, data: [] };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Get per-profile activity for MissionControl's activity grid
  ipcMain.handle("engine:getProfileActivityStatus", async () => {
    try {
      if (engineRef) {
        return { success: true, data: engineRef.getProfileActivityStatus() };
      }
      return { success: true, data: [] };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Pause the engine (stop processing but keep watching)
  ipcMain.handle("engine:pause", async () => {
    try {
      if (engineRef) {
        engineRef.pause();
      }
      enginePaused = true;
      return { success: true };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Resume the engine
  ipcMain.handle("engine:resume", async () => {
    try {
      if (engineRef) {
        engineRef.resume();
      }
      enginePaused = false;
      return { success: true };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Reload a specific profile's watchers/pollers
  ipcMain.handle("engine:reloadProfile", async (_event, profileId: number) => {
    try {
      if (engineRef) {
        engineRef.reloadProfile(profileId);
      }
      return { success: true };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Manually trigger a folder scan for a profile
  ipcMain.handle("engine:triggerScan", async (_event, profileId: number) => {
    try {
      if (!engineRef) {
        return { success: false, error: "Engine not initialized" };
      }
      const filesFound = await engineRef.triggerScan(profileId);
      logger.info(`[Engine] Manual scan for profile ${profileId}: found ${filesFound} files`);
      return { success: true, data: { filesFound } };
    } catch (error) {
      logger.error(`[Engine] Manual scan failed for profile ${profileId}:`, error);
      return { success: false, error: String(error) };
    }
  });

  // Manually re-process the local promo folder for a profile.
  // WHY separate from triggerScan: the local promo folder lives at a different path
  // with a different pattern than the main source folder. Folding promo scanning into
  // the main scan would force users who only want to re-process promos to also
  // re-scan their main folder.
  // Date filter (today_future / all) is honored; promo skip-set is bypassed because
  // this is an explicit manual re-process.
  ipcMain.handle("engine:triggerPromoScan", async (_event, profileId: number) => {
    try {
      if (!engineRef) {
        return { success: false, error: "Engine not initialized" };
      }
      const filesFound = await engineRef.triggerPromoScan(profileId);
      logger.info(`[Engine] Manual promo scan for profile ${profileId}: found ${filesFound} files`);
      return { success: true, data: { filesFound } };
    } catch (error) {
      logger.error(`[Engine] Manual promo scan failed for profile ${profileId}:`, error);
      return { success: false, error: String(error) };
    }
  });

  // Run one waiting promo again from its source file ("Start over" on To Do).
  // The waiting copy stays until the new one replaces it; see restartPromo().
  ipcMain.handle("engine:restartPromo", async (_event, releaseQueueId: number) => {
    try {
      if (!engineRef) return { success: false, error: "Engine not initialized" };
      const row = getConnection()
        .prepare(
          `SELECT profile_id, parsed_airdate FROM release_queue
           WHERE id = ? AND is_promo = 1 AND status = 'pending'`
        )
        .get(releaseQueueId) as { profile_id: number; parsed_airdate: string | null } | undefined;
      if (!row) return { success: false, error: "This promo is no longer waiting." };
      if (!row.parsed_airdate) {
        // Without a date neither the source file nor the copy to replace can be identified.
        return {
          success: false,
          error: "This promo has no air date, so its source file cannot be identified. Remove it, then re-process the show's promos.",
        };
      }
      const data = await engineRef.restartPromo(row.profile_id, row.parsed_airdate);
      logger.info(`[Engine] Promo restarted from ${data.from}: ${data.filename} (row ${releaseQueueId})`);
      return { success: true, data };
    } catch (error) {
      logger.error(`[Engine] Restarting promo ${releaseQueueId} failed:`, error);
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  // Retry a failed/corrupted download: clear history + release queue entry, then re-poll
  ipcMain.handle(
    "engine:retryDownload",
    async (_event, profileId: number, filename: string, releaseQueueId?: number) => {
      try {
        if (!engineRef) {
          return { success: false, error: "Engine not initialized" };
        }

        // Clear download history so the poller picks it up again
        const historyCleared = deleteHistoryByFilename(profileId, filename);
        logger.info(
          `[Engine] Retry: cleared ${historyCleared} history entry(s) for "${filename}" (profile ${profileId})`
        );

        // Remove the release queue entry if provided
        if (releaseQueueId) {
          const db = getConnection();
          db.prepare("DELETE FROM release_queue WHERE id = ?").run(releaseQueueId);
          logger.info(`[Engine] Retry: removed release queue entry ${releaseQueueId}`);
        }

        // Re-trigger ingest with the mechanism this profile actually uses.
        // WHY not triggerPoll unconditionally: folder-watch profiles have no
        // poller, so that silently no-opped and Retry reported success while
        // nothing reprocessed. See engine/retrigger.ts.
        const profile = getProfileById(profileId);
        const kind = await retriggerIngest(engineRef, profileId, profile?.source?.type);
        logger.info(`[Engine] Retry: ${kind} triggered for profile ${profileId}`);

        return { success: true };
      } catch (error) {
        logger.error(`[Engine] Retry download failed:`, error);
        return { success: false, error: String(error) };
      }
    }
  );

  // Force re-download: clear ALL download history AND pending release queue
  // entries for a profile, then re-poll.
  // WHY: When a file was downloaded but is now missing/corrupted, the user needs
  // a clean slate — both the download history (so the poller re-downloads) AND
  // the release queue (so the engine reprocesses instead of hitting the
  // scheduled-airdate dedupe that skips files with existing queue entries).
  ipcMain.handle("engine:forceRedownload", async (_event, profileId: number) => {
    if (forceRedownloadInFlight.has(profileId)) {
      return {
        success: false,
        error: "A re-download is already running for this profile — wait for it to finish.",
      };
    }
    forceRedownloadInFlight.add(profileId);
    try {
      if (!engineRef) {
        return { success: false, error: "Engine not initialized" };
      }

      const cleared = deleteHistoryByProfileId(profileId);
      logger.info(
        `[Engine] Force re-download: cleared ${cleared} history entries for profile ${profileId}`
      );

      // Clear release queue entries so the airdate dedupe doesn't skip files.
      // WHY we clear ALL statuses except 'released': the dedupe in
      // shouldSkipDueToExistingScheduledProgram() checks
      //   `status NOT IN ('error', 'cancelled')`
      // so 'pending' AND 'processed' entries both block re-download. Keeping
      // 'released' entries preserves the historical record of files that already
      // landed in automation — those shouldn't be re-queued.
      const db = getConnection();
      const queueResult = db
        .prepare("DELETE FROM release_queue WHERE profile_id = ? AND status != 'released'")
        .run(profileId);
      logger.info(
        `[Engine] Force re-download: cleared ${queueResult.changes} release queue entries for profile ${profileId}`
      );

      // Dispatch by source type — shared with retryDownload so the two cannot
      // drift apart again. See engine/retrigger.ts.
      const profile = getProfileById(profileId);
      await retriggerIngest(engineRef, profileId, profile?.source?.type);
      return { success: true, data: { historyClearedCount: cleared, queueClearedCount: queueResult.changes } };
    } catch (error) {
      logger.error(`[Engine] Force re-download failed:`, error);
      return { success: false, error: String(error) };
    } finally {
      forceRedownloadInFlight.delete(profileId);
    }
  });

  // Clear promo download history only and re-poll.
  // WHY separate from forceRedownload: main show files can be very large;
  // re-downloading them strains the remote server. This lets operators
  // re-download promos (small files) without touching main file history.
  ipcMain.handle("engine:forceRedownloadPromos", async (_event, profileId: number) => {
    try {
      if (!engineRef) {
        return { success: false, error: "Engine not initialized" };
      }

      const cleared = deleteHistoryBySourceType(profileId, "promo");
      logger.info(
        `[Engine] Force promo re-download: cleared ${cleared} promo history entries for profile ${profileId}`
      );

      await engineRef.triggerPoll(profileId);
      return { success: true, data: { historyClearedCount: cleared } };
    } catch (error) {
      logger.error(`[Engine] Force promo re-download failed:`, error);
      return { success: false, error: String(error) };
    }
  });

  // Diagnostic: gather everything needed to explain why a profile's expected
  // file for a given day does (or doesn't) appear in the calendar's "Programs
  // Today" section. Returns folder contents, download_history, release_queue,
  // and a per-file analysis correlating them.
  //
  // WHY: Folder-watch profiles can show "Watching for file" even after files
  // have been processed (skipped on subsequent runs via download_history). This
  // surface lets the user see exactly where the disconnect lives.
  ipcMain.handle("engine:diagnoseDayProfile", async (_event, profileId: number, dateStr: string) => {
    try {
      const profile = getProfileById(profileId);
      if (!profile) {
        return { success: false, error: `Profile ${profileId} not found` };
      }

      const db = getConnection();

      // The day to look for IN FILENAMES. Normally the selected day itself; for
      // a show whose supplier dates files a day off, it is the selected day
      // moved back by the profile's shift, so this panel finds the same file
      // the calendar shows on that day. (The calendar adds the shift to the
      // file's date; here we go the other way, hence the minus.)
      const fileDateStr = shiftIsoDate(dateStr, -getFileDateShiftDays(profile.schedule));

      // Folder contents (folder sources only)
      const folderInfo: {
        path: string | null;
        exists: boolean;
        pattern: string;
        matchingFiles: Array<{
          filename: string;
          parsedAirdate: string | null;
          matchesDate: boolean;
          mtime: string;
        }>;
      } = {
        path: null,
        exists: false,
        pattern: profile.source.filePattern,
        matchingFiles: [],
      };

      if (profile.source.type === "folder") {
        folderInfo.path = profile.source.path;
        folderInfo.exists = fs.existsSync(profile.source.path);
        if (folderInfo.exists) {
          let regex: RegExp | null = null;
          try {
            regex = new RegExp(profile.source.filePattern);
          } catch {
            regex = null;
          }
          if (regex) {
            const entries = fs.readdirSync(profile.source.path);
            for (const filename of entries) {
              if (!regex.test(filename)) continue;
              const fullPath = path.join(profile.source.path, filename);
              let mtime = "";
              try {
                const stat = fs.statSync(fullPath);
                if (!stat.isFile()) continue;
                mtime = String(Math.floor(stat.mtimeMs / 1000));
              } catch {
                continue;
              }
              const match = parseFilenameTokens(filename, profile.source.filePattern);
              const airdate = extractAirdate(match);
              folderInfo.matchingFiles.push({
                filename,
                parsedAirdate: airdate,
                matchesDate: airdate ? airdate.startsWith(fileDateStr) : false,
                mtime,
              });
            }
          }
        }
      }

      // download_history rows for this profile
      const historyRows = db
        .prepare(
          `SELECT remote_filename, remote_mtime, source_type, downloaded_at
           FROM download_history
           WHERE profile_id = ?
           ORDER BY downloaded_at DESC
           LIMIT 200`
        )
        .all(profileId) as Array<{
          remote_filename: string;
          remote_mtime: string;
          source_type: string;
          downloaded_at: string;
        }>;

      // release_queue rows for this profile (broad — we want to see them all)
      const queueRows = db
        .prepare(
          `SELECT id, file_path, parsed_airdate, release_time, status,
                  created_at, released_at, is_promo
           FROM release_queue
           WHERE profile_id = ?
           ORDER BY COALESCE(parsed_airdate, release_time) DESC
           LIMIT 200`
        )
        .all(profileId) as Array<{
          id: number;
          file_path: string;
          parsed_airdate: string | null;
          release_time: string;
          status: string;
          created_at: string;
          released_at: string | null;
          is_promo: number;
        }>;

      // release_queue rows scoped to the SELECTED DAY (main + promo, no limit).
      // WHY separate from the sampled list above: the sample sorts by airdate DESC
      // and caps at 20 rows, so a released main from an earlier run can be pushed
      // off screen even though it's the answer to "is there a main for this day?"
      // This query always returns every row for the requested airdate, regardless
      // of status, so we can definitively tell what the calendar sees for the day.
      const queueForDayRows = db
        .prepare(
          `SELECT id, file_path, parsed_airdate, release_time, status,
                  created_at, released_at, is_promo
           FROM release_queue
           WHERE profile_id = ?
           AND parsed_airdate = ?`
        )
        .all(profileId, fileDateStr) as Array<{
          id: number;
          file_path: string;
          parsed_airdate: string | null;
          release_time: string;
          status: string;
          created_at: string;
          released_at: string | null;
          is_promo: number;
        }>;

      // download_history rows scoped to the SELECTED DAY's airdate.
      // WHY separate from historyRows above: historyRows is profile-wide and
      // sorted by downloaded_at, so a day with no file at all still renders a
      // long list of unrelated filenames — which reads as "files were
      // downloaded for this day" and sends the operator chasing a processing
      // bug that doesn't exist. The real answer is "was anything ever
      // downloaded FOR this airdate", which is what this list shows.
      // Scoped by filename airdate, not downloaded_at: pre-delivered shows are
      // fetched days before they air.
      const historyForDay = filterHistoryByAirdate(
        historyRows,
        profile.source.filePattern,
        fileDateStr
      );

      // jobs rows for this profile — reveals processing failures that leave
      // download_history populated but release_queue empty (the silent-failure
      // mode we're hunting).
      const jobRows = db
        .prepare(
          `SELECT id, filename, duration_seconds, status, error_message, timestamp
           FROM jobs
           WHERE profile_id = ?
           ORDER BY timestamp DESC
           LIMIT 100`
        )
        .all(profileId) as Array<{
          id: number;
          filename: string;
          duration_seconds: number | null;
          status: string;
          error_message: string | null;
          timestamp: string;
        }>;

      // Per-file correlation: for each folder file, is it in history? in queue?
      const historySet = new Set(historyRows.map((h) => `${h.remote_filename}\0${h.remote_mtime}`));
      const queueByFilename = new Map<string, typeof queueRows>();
      for (const row of queueRows) {
        const base = (row.file_path.split(/[\\/]/).pop() || row.file_path).toLowerCase();
        const list = queueByFilename.get(base) || [];
        list.push(row);
        queueByFilename.set(base, list);
      }

      // Index jobs by filename for correlation (basename, lowercase). Jobs store
      // the processed filename which may differ from the source filename when a
      // release-rename template is applied, so we key by both basename variants.
      const jobsByFilename = new Map<string, typeof jobRows>();
      for (const row of jobRows) {
        const base = (row.filename.split(/[\\/]/).pop() || row.filename).toLowerCase();
        const list = jobsByFilename.get(base) || [];
        list.push(row);
        jobsByFilename.set(base, list);
      }

      // FTP/SFTP sources have no local folder to scan, which used to leave the
      // whole per-file analysis empty ("diagnose says nothing has happened").
      // download_history is the poller's record of what it saw — build the
      // same correlation from it instead.
      if (profile.source.type !== "folder") {
        folderInfo.path = profile.source.path;
        folderInfo.exists = true;
        const seen = new Set<string>();
        for (const h of historyRows) {
          if (seen.has(h.remote_filename)) continue;
          seen.add(h.remote_filename);
          const match = parseFilenameTokens(h.remote_filename, profile.source.filePattern);
          if (!match) continue;
          const airdate = extractAirdate(match);
          folderInfo.matchingFiles.push({
            filename: h.remote_filename,
            parsedAirdate: airdate,
            matchesDate: airdate ? airdate.startsWith(fileDateStr) : false,
            mtime: h.remote_mtime,
          });
        }
      }

      // WHY airdate index: holding/release templates RENAME files (e.g.
      // "NightwatchSunday_070526.wav" becomes "NWCH_20260705.wav" in holding),
      // so basename correlation alone reports "release_queue rows: 0" for a
      // file that absolutely has a queue row — which sends the operator
      // hunting a download problem that doesn't exist.
      // WHY exclude promo rows: the files being correlated matched the MAIN
      // source pattern. A promo queue row sharing the airdate (promos usually
      // do) would falsely satisfy the correlation and hide a stuck main file —
      // "downloaded, no job, no row" is precisely the failure being hunted.
      const queueByAirdate = new Map<string, typeof queueRows>();
      for (const row of queueRows) {
        if (!row.parsed_airdate || row.is_promo) continue;
        const list = queueByAirdate.get(row.parsed_airdate) || [];
        list.push(row);
        queueByAirdate.set(row.parsed_airdate, list);
      }

      const correlation = folderInfo.matchingFiles.map((f) => {
        const base = f.filename.toLowerCase();
        const byName = queueByFilename.get(base) || [];
        const byAirdate = (f.parsedAirdate && queueByAirdate.get(f.parsedAirdate)) || [];
        const matchedByAirdateOnly = byName.length === 0 && byAirdate.length > 0;
        const queueMatches = byName.length > 0 ? byName : byAirdate;
        const jobMatches = jobsByFilename.get(base) || [];
        return {
          filename: f.filename,
          parsedAirdate: f.parsedAirdate,
          matchesSelectedDate: f.matchesDate,
          inDownloadHistory: historySet.has(`${f.filename}\0${f.mtime}`),
          releaseQueueRowCount: queueMatches.length,
          releaseQueueStatuses: queueMatches.map((r) => r.status),
          /** True when rows were found via parsed airdate (file was renamed by a template). */
          releaseQueueMatchedByAirdate: matchedByAirdateOnly,
          jobRowCount: jobMatches.length,
          jobStatuses: jobMatches.map((j) => j.status),
          // WHY only the newest job's error: this used to be
          // `jobMatches.find(j => j.error_message)`, which scans newest-first and
          // returns the most recent job that CARRIES an error — skipping right
          // past a later success. A file that failed during the ffmpeg outage and
          // reprocessed cleanly days later still displayed the old ENOENT under
          // "last error", so a healed file looked broken and sent people chasing
          // a fault that no longer existed. jobRows is ORDER BY timestamp DESC,
          // so index 0 is the current state — if that succeeded, there is no
          // current error to report.
          lastJobError: jobMatches[0]?.error_message || null,
        };
      });

      return {
        success: true,
        data: {
          profileName: profile.name,
          sourceType: profile.source.type,
          selectedDate: dateStr,
          folder: folderInfo,
          downloadHistoryCount: historyRows.length,
          downloadHistorySample: historyRows.slice(0, 20),
          downloadHistoryForDay: historyForDay,
          releaseQueueCount: queueRows.length,
          releaseQueueSample: queueRows.slice(0, 20),
          releaseQueueForDay: queueForDayRows,
          jobsCount: jobRows.length,
          jobsSample: jobRows.slice(0, 30),
          correlation,
        },
      };
    } catch (error) {
      logger.error(`[Engine] Diagnose day profile failed:`, error);
      return { success: false, error: String(error) };
    }
  });

  // Manually trigger FTP poll for a profile
  ipcMain.handle("engine:triggerPoll", async (_event, profileId: number) => {
    try {
      if (!engineRef) {
        return { success: false, error: "Engine not initialized" };
      }
      await engineRef.triggerPoll(profileId);
      logger.info(`[Engine] Manual FTP poll completed for profile ${profileId}`);
      return { success: true };
    } catch (error) {
      logger.error(`[Engine] Manual FTP poll failed for profile ${profileId}:`, error);
      return { success: false, error: String(error) };
    }
  });
};
