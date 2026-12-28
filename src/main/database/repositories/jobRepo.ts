/**
 * Job Repository - CRUD operations for the jobs table.
 * Tracks processing runs for auditing and invoicing.
 */
import type { IJob, JobStatus } from "../../../shared/types";
import { getConnection } from "../connection";

interface JobRow {
  id: number;
  profile_id: number;
  filename: string;
  duration_seconds: number | null;
  status: string;
  error_message: string | null;
  timestamp: string;
  metadata_json: string | null;
}

/**
 * Normalize legacy job statuses into the current JobStatus union.
 *
 * WHY: Older databases may contain statuses like "success", "error", or "done".
 * The renderer expects a strict set and will display "UNKNOWN" otherwise.
 */
const normalizeJobStatus = (raw: string | null | undefined): JobStatus => {
  const value = (raw ?? "").trim().toLowerCase();

  if (value === "completed" || value === "complete" || value === "success" || value === "done") {
    return "completed";
  }

  if (value === "failed" || value === "fail" || value === "error") {
    return "failed";
  }

  if (value === "processing" || value === "running" || value === "in_progress") {
    return "processing";
  }

  // Default to pending to avoid crashing UI on unexpected historical values.
  return "pending";
};

/**
 * Get jobs within the last N days.
 *
 * WHY: Used for CSV export and dashboard history views without pulling the entire DB.
 */
export const getJobsWithinLastDays = (days: number, limit: number = 5000): IJob[] => {
  const safeDays = Number.isFinite(days) && days > 0 ? Math.floor(days) : 0;
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 5000;
  if (safeDays <= 0) return [];

  const db = getConnection();
  try {
    const rows = db
      .prepare(
        `SELECT * FROM jobs
         WHERE datetime(timestamp) >= datetime('now', '-' || ? || ' days')
         ORDER BY timestamp DESC
         LIMIT ?`
      )
      .all(safeDays, safeLimit) as JobRow[];
    return rows.map(rowToJob);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn("[JobRepo] Failed to query jobs for export:", error);
    return [];
  }
};

/**
 * Get all jobs (bounded).
 *
 * WHY: CSV export needs a predictable cap to avoid creating enormous files accidentally.
 */
export const getAllJobs = (limit: number = 5000): IJob[] => {
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 5000;
  const db = getConnection();
  try {
    const rows = db
      .prepare("SELECT * FROM jobs ORDER BY timestamp DESC LIMIT ?")
      .all(safeLimit) as JobRow[];
    return rows.map(rowToJob);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn("[JobRepo] Failed to query all jobs:", error);
    return [];
  }
};

/**
 * Normalize DB timestamps into an ISO string that Date() can always parse.
 *
 * WHY: SQLite defaults like datetime('now') produce "YYYY-MM-DD HH:MM:SS" which
 * renders as "Invalid Date" in some JS environments. The UI expects ISO.
 */
const normalizeTimestamp = (raw: string | null | undefined): string => {
  // WHY: Returning "now" makes dashboards appear to "count upwards" as polling refreshes.
  // Use a stable sentinel so timestamps never drift.
  if (!raw) return "";

  // Already ISO-like
  if (raw.includes("T")) return raw;

  // Legacy sqlite datetime: "YYYY-MM-DD HH:MM:SS"
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})/);
  if (m) {
    const [, date, time] = m;
    return `${date}T${time}Z`;
  }

  // Fallback: trust Date parsing if possible
  const d = new Date(raw);
  // If still unparseable, keep the raw string stable so UI can show "Unknown time".
  return Number.isNaN(d.getTime()) ? raw : d.toISOString();
};

/**
 * Converts a database row to an IJob object.
 */
const rowToJob = (row: JobRow): IJob => ({
  id: row.id,
  profileId: row.profile_id,
  filename: row.filename,
  durationSeconds: row.duration_seconds,
  // WHY: Keep renderer status badges consistent even with historical DB values.
  status: normalizeJobStatus(row.status),
  errorMessage: row.error_message ?? undefined,
  // WHY: Renderer calls new Date(job.timestamp) frequently (Dashboard + Calendar).
  // Normalizing here prevents repeated UI-side heuristics.
  timestamp: normalizeTimestamp(row.timestamp),
  metadata: (() => {
    try {
      return row.metadata_json ? JSON.parse(row.metadata_json) : undefined;
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn("[JobRepo] Failed to parse job metadata_json:", error);
      return undefined;
    }
  })(),
});

/**
 * Creates a new job record.
 */
export const createJob = (job: Omit<IJob, "id" | "timestamp"> & { timestamp?: string }): number => {
  const db = getConnection();
  const stmt = db.prepare(
    `INSERT INTO jobs (profile_id, filename, duration_seconds, status, error_message, metadata_json, timestamp)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const result = stmt.run(
    job.profileId,
    job.filename,
    job.durationSeconds,
    job.status,
    job.errorMessage ?? null,
    job.metadata ? JSON.stringify(job.metadata) : null,
    job.timestamp || new Date().toISOString() // Use provided timestamp or current UTC ISO
  );
  return result.lastInsertRowid as number;
};

/**
 * Updates a job's status.
 */
export const updateJobStatus = (id: number, status: JobStatus, errorMessage?: string): boolean => {
  const db = getConnection();
  const stmt = db.prepare("UPDATE jobs SET status = ?, error_message = ? WHERE id = ?");
  const result = stmt.run(status, errorMessage ?? null, id);
  return result.changes > 0;
};

/**
 * Updates a job's duration after processing completes.
 */
export const updateJobDuration = (id: number, durationSeconds: number): boolean => {
  const db = getConnection();
  const stmt = db.prepare("UPDATE jobs SET duration_seconds = ? WHERE id = ?");
  const result = stmt.run(durationSeconds, id);
  return result.changes > 0;
};

/**
 * Retrieves a job by ID.
 */
export const getJobById = (id: number): IJob | null => {
  const db = getConnection();
  const row = db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
  return row ? rowToJob(row) : null;
};

/**
 * Retrieves all jobs for a profile.
 */
export const getJobsByProfileId = (profileId: number): IJob[] => {
  const db = getConnection();
  const rows = db
    .prepare("SELECT * FROM jobs WHERE profile_id = ? ORDER BY timestamp DESC")
    .all(profileId) as JobRow[];
  return rows.map(rowToJob);
};

/**
 * Retrieves jobs within a date range (for invoicing).
 */
export const getJobsByDateRange = (
  profileId: number,
  startDate: string,
  endDate: string
): IJob[] => {
  const db = getConnection();
  const rows = db
    .prepare(
      `SELECT * FROM jobs 
       WHERE profile_id = ? 
       AND timestamp >= ? 
       AND timestamp <= ?
       AND status = 'completed'
       ORDER BY timestamp`
    )
    .all(profileId, startDate, endDate) as JobRow[];
  return rows.map(rowToJob);
};

/**
 * Retrieves recent jobs across all profiles.
 */
export const getRecentJobs = (limit: number = 50): IJob[] => {
  const db = getConnection();
  const rows = db
    .prepare("SELECT * FROM jobs ORDER BY timestamp DESC LIMIT ?")
    .all(limit) as JobRow[];
  return rows.map(rowToJob);
};

/**
 * Retrieves jobs by status.
 */
export const getJobsByStatus = (status: JobStatus): IJob[] => {
  const db = getConnection();
  const rows = db
    .prepare("SELECT * FROM jobs WHERE status = ? ORDER BY timestamp DESC")
    .all(status) as JobRow[];
  return rows.map(rowToJob);
};

/**
 * Gets job statistics for a profile within a date range.
 */
export const getJobStats = (
  profileId: number,
  startDate: string,
  endDate: string
): { totalJobs: number; totalDuration: number; completed: number; failed: number } => {
  const db = getConnection();
  const row = db
    .prepare(
      `SELECT 
         COUNT(*) as total_jobs,
         COALESCE(SUM(duration_seconds), 0) as total_duration,
         SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed
       FROM jobs 
       WHERE profile_id = ? AND timestamp >= ? AND timestamp <= ?`
    )
    .get(profileId, startDate, endDate) as
    | {
        total_jobs: number;
        total_duration: number;
        completed: number;
        failed: number;
      }
    | undefined;

  return {
    totalJobs: row?.total_jobs ?? 0,
    totalDuration: row?.total_duration ?? 0,
    completed: row?.completed ?? 0,
    failed: row?.failed ?? 0,
  };
};

/**
 * Deletes all jobs for a profile (used when deleting a profile).
 */
export const deleteJobsByProfileId = (profileId: number): number => {
  const db = getConnection();
  const stmt = db.prepare("DELETE FROM jobs WHERE profile_id = ?");
  const result = stmt.run(profileId);
  return result.changes;
};

/**
 * Mark jobs left in 'pending'/'processing' by a crash or hard quit as failed.
 *
 * WHY: The job queue is in-memory. After a restart, rows stuck in an active
 * status can never complete and would pollute history and stats as phantom
 * in-flight work. Called once at app startup, before the engine starts.
 *
 * Also releases those jobs' download_history rows so the interrupted files are
 * ingested again instead of being skipped by dedupe forever (see below).
 *
 * @returns number of jobs marked failed (0 on error — startup must not crash)
 */
export const resetStaleActiveJobs = (): number => {
  const db = getConnection();
  try {
    // Release the download history of every interrupted job BEFORE marking it
    // failed (afterwards they are indistinguishable from genuine failures).
    //
    // WHY: download_history says "already fetched, skip it". For a job that
    // never finished that is a lie that lasts forever — the poller/watcher
    // dedupes against it and the show is never processed. Dropping the row lets
    // the next poll (FTP/SFTP) or startup scan (folder) pick the file up again.
    //
    // WHY only interrupted jobs: a job that failed on its own keeps its history
    // on purpose, so a genuinely bad file is not re-fetched on every restart.
    // jobs.filename is the local basename, which equals remote_filename for
    // both poller downloads and watched-folder files.
    const released = db
      .prepare(
        `DELETE FROM download_history
         WHERE EXISTS (
           SELECT 1 FROM jobs j
           WHERE j.profile_id = download_history.profile_id
             AND j.filename = download_history.remote_filename
             AND j.status IN ('pending', 'processing')
         )`
      )
      .run();
    if (released.changes > 0) {
      // eslint-disable-next-line no-console
      console.log(
        `[JobRepo] Released ${released.changes} download-history row(s) for interrupted job(s) so they are re-ingested`
      );
    }

    const stmt = db.prepare(
      `UPDATE jobs
       SET status = 'failed', error_message = 'Interrupted by application restart'
       WHERE status IN ('pending', 'processing')`
    );
    const result = stmt.run();
    return result.changes;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn("[JobRepo] Failed to reset stale jobs:", error);
    return 0;
  }
};

/**
 * Prune jobs older than the specified number of days.
 *
 * WHY: Job tables can grow indefinitely on long-running installs. We provide a safe default
 * retention window and an automated pruning mechanism.
 */
export const pruneJobsOlderThanDays = (days: number): number => {
  const safeDays = Number.isFinite(days) && days > 0 ? Math.floor(days) : 0;
  if (safeDays <= 0) return 0;

  const db = getConnection();
  try {
    // WHY: Some historical rows may store timestamps in sqlite default formats.
    // Using datetime() makes the comparison robust across ISO and legacy strings.
    const stmt = db.prepare(
      `DELETE FROM jobs WHERE datetime(timestamp) < datetime('now', '-' || ? || ' days')`
    );
    const result = stmt.run(safeDays);
    return result.changes;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn("[JobRepo] Failed to prune jobs:", error);
    return 0;
  }
};
