/**
 * Job IPC Handlers - Query job history for UI display.
 */
import { ipcMain } from "electron";
import fs from "node:fs";
import type { JobStatus } from "../../shared/types";
import {
  getJobById,
  getJobsByProfileId,
  getJobsByDateRange,
  getRecentJobs,
  getJobsByStatus,
  getJobStats,
  getJobsWithinLastDays,
  getAllJobs,
  pruneJobsOlderThanDays,
} from "../database/repositories/jobRepo";
import { getDownloadHistory } from "../database/repositories/historyRepo";
import { getConnection } from "../database/connection";
import { exportJobsCsvToFile } from "../services/jobExportService";

interface JobTimelineEvent {
  type: "downloaded" | "queued" | "processing" | "completed" | "failed" | "held" | "scheduled" | "released" | "error" | "confirmed";
  at: string;
  message: string;
  details?: Record<string, unknown>;
}

/**
 * Registers all job-related IPC handlers.
 */
export const registerJobHandlers = (): void => {
  // Get recent jobs across all profiles
  ipcMain.handle("jobs:getRecent", async (_event, limit?: number) => {
    try {
      const jobs = getRecentJobs(limit ?? 50);
      return { success: true, data: jobs };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Get jobs for a specific profile
  ipcMain.handle("jobs:getByProfile", async (_event, profileId: number) => {
    try {
      const jobs = getJobsByProfileId(profileId);
      return { success: true, data: jobs };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Get a single job by ID
  ipcMain.handle("jobs:getById", async (_event, id: number) => {
    try {
      const job = getJobById(id);
      if (!job) {
        return { success: false, error: "Job not found" };
      }
      return { success: true, data: job };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Get jobs by status (for monitoring)
  ipcMain.handle("jobs:getByStatus", async (_event, status: JobStatus) => {
    try {
      const jobs = getJobsByStatus(status);
      return { success: true, data: jobs };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Get jobs within a date range (for calendar/invoicing)
  ipcMain.handle(
    "jobs:getByDateRange",
    async (_event, profileId: number, startDate: string, endDate: string) => {
      try {
        const jobs = getJobsByDateRange(profileId, startDate, endDate);
        return { success: true, data: jobs };
      } catch (error) {
        return { success: false, error: String(error) };
      }
    }
  );

  // Prune jobs older than N days
  ipcMain.handle("jobs:pruneOlderThanDays", async (_event, days: number) => {
    try {
      const changes = pruneJobsOlderThanDays(days);
      return { success: true, data: { deleted: changes } };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Export jobs to CSV at a provided path
  ipcMain.handle(
    "jobs:exportCsv",
    async (
      _event,
      options: {
        filePath: string;
        lastNDays?: number;
        limit?: number;
      }
    ) => {
      try {
        if (!options?.filePath || typeof options.filePath !== "string") {
          return { success: false, error: "Missing filePath" };
        }

        const result = exportJobsCsvToFile({
          filePath: options.filePath,
          lastNDays: options.lastNDays,
          limit: options.limit,
        });

        return { success: true, data: { rows: result.rows } };
      } catch (error) {
        return { success: false, error: String(error) };
      }
    }
  );

  // Get a stitched timeline for a job
  ipcMain.handle("jobs:getTimeline", async (_event, jobId: number) => {
    try {
      const job = getJobById(jobId);
      if (!job) return { success: false, error: "Job not found" };

      const events: JobTimelineEvent[] = [];

      // Job creation event
      if (job.timestamp) {
        events.push({
          type: "queued",
          at: job.timestamp,
          message: `Queued: ${job.filename}`,
        });
      }

      // Job status event (best-effort; we don't have started/completed timestamps stored)
      if (job.status && job.timestamp) {
        // WHY: JobStatus includes "pending" but the timeline uses "queued" as the user-facing event.
        const normalizedType: JobTimelineEvent["type"] =
          job.status === "pending"
            ? "queued"
            : job.status === "completed"
              ? "completed"
              : job.status === "failed"
                ? "failed"
                : job.status;
        events.push({
          type: normalizedType,
          at: job.timestamp,
          message:
            job.status === "completed"
              ? "Processing completed"
              : job.status === "failed"
                ? `Processing failed${job.errorMessage ? `: ${job.errorMessage}` : ""}`
                : `Status: ${job.status}`,
        });
      }

      // Download history (FTP/SFTP only) - correlate by exact remote filename when possible.
      const download = getDownloadHistory(job.profileId, job.filename);
      if (download?.downloadedAt) {
        events.push({
          type: "downloaded",
          at: download.downloadedAt,
          message: "Downloaded from remote source",
          details: {
            remoteFilename: download.remoteFilename,
            remoteMtime: download.remoteMtime,
            localPath: download.localPath,
          },
        });
      }

      // Release queue events - best-effort match using file_path contains filename.
      const db = getConnection();
      const rows = db
        .prepare(
          `SELECT * FROM release_queue
           WHERE profile_id = ?
             AND file_path LIKE '%' || ? || '%'
           ORDER BY created_at DESC
           LIMIT 10`
        )
        .all(job.profileId, job.filename) as Array<Record<string, unknown>>;

      for (const row of rows) {
        const status = String((row as any).status ?? "");
        const createdAt = String((row as any).created_at ?? "");
        const releaseTime = String((row as any).release_time ?? "");
        const releasedAt = String((row as any).released_at ?? "");
        const errorMessage = String((row as any).error_message ?? "");

        if (createdAt) {
          events.push({
            type: status === "pending" ? "scheduled" : (status as any),
            at: createdAt,
            message:
              status === "processed"
                ? "Processed and ready"
                : status === "pending"
                  ? `Scheduled for release at ${releaseTime || "(unknown)"}`
                  : status === "released"
                    ? "Released to automation"
                    : status === "confirmed"
                      ? "Confirmed"
                      : status === "error"
                        ? `Release error${errorMessage ? `: ${errorMessage}` : ""}`
                        : `Release status: ${status}`,
            details: {
              filePath: (row as any).file_path,
              parsedAirdate: (row as any).parsed_airdate,
              releaseTime,
              releasedAt,
            },
          });
        }

        if (status === "released" && releasedAt) {
          events.push({
            type: "released",
            at: releasedAt,
            message: "Released to automation",
            details: { filePath: (row as any).file_path },
          });
        }
      }

      // Sort ascending by time (best-effort)
      events.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

      return { success: true, data: { job, events } };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  // Get job statistics for a profile (for invoicing)
  ipcMain.handle(
    "jobs:getStats",
    async (_event, profileId: number, startDate: string, endDate: string) => {
      try {
        const stats = getJobStats(profileId, startDate, endDate);
        return { success: true, data: stats };
      } catch (error) {
        return { success: false, error: String(error) };
      }
    }
  );

  // Legacy handler for backward compatibility
  ipcMain.handle("get-invoices", async () => {
    // TODO: implement invoice retrieval
    return [];
  });
};
