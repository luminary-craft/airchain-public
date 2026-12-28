/**
 * Database connection singleton for better-sqlite3.
 * Manages the SQLite connection lifecycle and runs migrations.
 *
 * Gracefully falls back to an in-memory stub if the native module
 * fails to load (e.g., when not rebuilt for Electron).
 */
import path from "node:path";
import fs from "node:fs";
import { app } from "electron";
import { runMigrations } from "./migrator";

// Try to import better-sqlite3, fall back to stub if unavailable
let Database: typeof import("better-sqlite3") | null = null;
let loadError: Error | null = null;

try {
  // Dynamic import to catch native module loading errors
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- a static import cannot be wrapped in try/catch; this fallback is load-bearing
  Database = require("better-sqlite3");
} catch (err) {
  loadError = err instanceof Error ? err : new Error(String(err));
  console.warn("[Database] Failed to load better-sqlite3 native module:", loadError.message);
  console.warn(
    "[Database] To fix: Install Visual Studio Build Tools with Windows SDK, then run 'npm run rebuild'"
  );
}

interface StubDbSnapshot {
  profileIdCounter: number;
  jobIdCounter: number;
  historyIdCounter: number;
  releaseQueueIdCounter: number;
  profiles: Array<Record<string, unknown>>;
  jobs: Array<Record<string, unknown>>;
  downloadHistory: Array<Record<string, unknown>>;
  releaseQueue: Array<Record<string, unknown>>;
}

const getStubDbPath = (): string | null => {
  try {
    // WHY: Electron userData is the canonical place for app state.
    // If app isn't ready yet, this can throw.
    const userData = app.getPath("userData");
    return path.join(userData, "bridge.stub-db.json");
  } catch {
    return null;
  }
};

// Type for either real or stub database
interface DatabaseInterface {
  prepare: (sql: string) => {
    run: (...params: unknown[]) => { lastInsertRowid: number | bigint; changes: number };
    get: (...params: unknown[]) => unknown | undefined;
    all: (...params: unknown[]) => unknown[];
  };
  exec: (sql: string) => void;
  close: () => void;
}

/**
 * In-memory stub database for development when native module isn't available.
 * Stores data in Maps to provide session persistence.
 */
const createStubDb = (): DatabaseInterface => {
  // Storage maps keyed by table name
  const profiles = new Map<number, Record<string, unknown>>();
  const jobs = new Map<number, Record<string, unknown>>();
  const downloadHistory = new Map<string, Record<string, unknown>>();
  const releaseQueue = new Map<number, Record<string, unknown>>();

  let profileIdCounter = 1;
  let jobIdCounter = 1;
  let historyIdCounter = 1;
  let releaseQueueIdCounter = 1;

  const stubPath = getStubDbPath();

  const persist = (): void => {
    if (!stubPath) return;
    try {
      const snapshot: StubDbSnapshot = {
        profileIdCounter,
        jobIdCounter,
        historyIdCounter,
        releaseQueueIdCounter,
        profiles: Array.from(profiles.values()),
        jobs: Array.from(jobs.values()),
        downloadHistory: Array.from(downloadHistory.values()),
        releaseQueue: Array.from(releaseQueue.values()),
      };
      fs.mkdirSync(path.dirname(stubPath), { recursive: true });
      fs.writeFileSync(stubPath, JSON.stringify(snapshot, null, 2), "utf8");
    } catch (error) {
      console.warn("[Database] Failed to persist stub DB:", error);
    }
  };

  const load = (): void => {
    if (!stubPath) return;
    try {
      if (!fs.existsSync(stubPath)) return;
      const raw = fs.readFileSync(stubPath, "utf8");
      const snapshot = JSON.parse(raw) as Partial<StubDbSnapshot>;

      // WHY: Accept partial snapshots across versions.
      profileIdCounter = typeof snapshot.profileIdCounter === "number" ? snapshot.profileIdCounter : profileIdCounter;
      jobIdCounter = typeof snapshot.jobIdCounter === "number" ? snapshot.jobIdCounter : jobIdCounter;
      historyIdCounter = typeof snapshot.historyIdCounter === "number" ? snapshot.historyIdCounter : historyIdCounter;
      releaseQueueIdCounter =
        typeof snapshot.releaseQueueIdCounter === "number" ? snapshot.releaseQueueIdCounter : releaseQueueIdCounter;

      for (const row of snapshot.profiles ?? []) {
        const id = Number((row as any).id);
        if (!Number.isFinite(id)) continue;
        profiles.set(id, row);
      }

      for (const row of snapshot.jobs ?? []) {
        const id = Number((row as any).id);
        if (!Number.isFinite(id)) continue;
        jobs.set(id, row);
      }

      for (const row of snapshot.downloadHistory ?? []) {
        const profileId = Number((row as any).profile_id);
        const remoteFilename = String((row as any).remote_filename ?? "");
        const remoteMtime = String((row as any).remote_mtime ?? "");
        if (!Number.isFinite(profileId) || !remoteFilename || !remoteMtime) continue;
        const key = `${profileId}:${remoteFilename}:${remoteMtime}`;
        downloadHistory.set(key, row);
      }

      for (const row of snapshot.releaseQueue ?? []) {
        const id = Number((row as any).id);
        if (!Number.isFinite(id)) continue;
        releaseQueue.set(id, row);
      }
    } catch (error) {
      console.warn("[Database] Failed to load stub DB:", error);
    }
  };

  // Load persisted state if available.
  load();

  return {
    prepare: (sql: string) => {
      const sqlLower = sql.toLowerCase().trim();

      return {
        run: (...params: unknown[]) => {
          // INSERT INTO profiles
          if (sqlLower.includes("insert") && sqlLower.includes("profiles")) {
            const id = profileIdCounter++;
            const [name, active, configJson] = params as [string, number, string];
            profiles.set(id, {
              id,
              name,
              active,
              config_json: configJson,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            });
            persist();
            return { lastInsertRowid: id, changes: 1 };
          }

          // DELETE FROM jobs
          if (sqlLower.includes("delete") && sqlLower.includes("from jobs")) {
            // WHY: Used by profile deletion and job retention pruning.
            // We implement only the patterns used by our repositories.

            // DELETE FROM jobs WHERE profile_id = ?
            if (sqlLower.includes("where profile_id")) {
              const [profileId] = params as [number];
              const beforeSize = jobs.size;
              for (const [id, row] of jobs.entries()) {
                if ((row as any).profile_id === profileId) jobs.delete(id);
              }
              const changes = beforeSize - jobs.size;
              if (changes > 0) persist();
              return { lastInsertRowid: 0, changes };
            }

            // DELETE FROM jobs WHERE datetime(timestamp) < datetime('now', '-' || ? || ' days')
            if (sqlLower.includes("datetime(timestamp)") && sqlLower.includes("' days'")) {
              const [daysRaw] = params as [number];
              const days = Number.isFinite(daysRaw) && daysRaw > 0 ? Math.floor(daysRaw) : 0;
              if (days <= 0) return { lastInsertRowid: 0, changes: 0 };

              const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
              const beforeSize = jobs.size;
              for (const [id, row] of jobs.entries()) {
                const ts = String((row as any).timestamp ?? "");
                const parsed = Date.parse(ts);
                // WHY: If timestamp can't be parsed, keep it rather than deleting unexpectedly.
                if (!Number.isNaN(parsed) && parsed < cutoff) jobs.delete(id);
              }
              const changes = beforeSize - jobs.size;
              if (changes > 0) persist();
              return { lastInsertRowid: 0, changes };
            }

            return { lastInsertRowid: 0, changes: 0 };
          }

          // UPDATE profiles
          if (sqlLower.includes("update") && sqlLower.includes("profiles")) {
            if (sqlLower.includes("set active = not active")) {
              // Toggle active
              const [id] = params as [number];
              const profile = profiles.get(id);
              if (profile) {
                profile.active = profile.active ? 0 : 1;
                profile.updated_at = new Date().toISOString();
                persist();
                return { lastInsertRowid: id, changes: 1 };
              }
            } else {
              // Full update
              const [name, active, configJson, id] = params as [string, number, string, number];
              const profile = profiles.get(id);
              if (profile) {
                profile.name = name;
                profile.active = active;
                profile.config_json = configJson;
                profile.updated_at = new Date().toISOString();
                persist();
                return { lastInsertRowid: id, changes: 1 };
              }
            }
            return { lastInsertRowid: 0, changes: 0 };
          }

          // DELETE FROM profiles
          if (sqlLower.includes("delete") && sqlLower.includes("profiles")) {
            const [id] = params as [number];
            const deleted = profiles.delete(id);
            if (deleted) persist();
            return { lastInsertRowid: 0, changes: deleted ? 1 : 0 };
          }

          // INSERT INTO jobs
          if (sqlLower.includes("insert") && sqlLower.includes("jobs")) {
            const id = jobIdCounter++;
            // WHY: jobRepo inserts explicit columns; store with those column names
            // so jobRepo can read them back reliably.
            const [
              profileId,
              filename,
              durationSeconds,
              status,
              errorMessage,
              metadataJson,
              timestamp,
            ] = params as [number, string, number | null, string, string | null, string | null, string];
            jobs.set(id, {
              id,
              profile_id: profileId,
              filename,
              duration_seconds: durationSeconds,
              status,
              error_message: errorMessage,
              metadata_json: metadataJson,
              timestamp,
            });
            persist();
            return { lastInsertRowid: id, changes: 1 };
          }

          // UPDATE jobs status
          if (sqlLower.includes("update") && sqlLower.includes("jobs") && sqlLower.includes("set status")) {
            const [status, errorMessage, id] = params as [string, string | null, number];
            const job = jobs.get(id);
            if (job) {
              job.status = status;
              job.error_message = errorMessage;
              persist();
              return { lastInsertRowid: id, changes: 1 };
            }
            return { lastInsertRowid: 0, changes: 0 };
          }

          // UPDATE jobs duration
          if (
            sqlLower.includes("update") &&
            sqlLower.includes("jobs") &&
            sqlLower.includes("set duration_seconds")
          ) {
            const [durationSeconds, id] = params as [number, number];
            const job = jobs.get(id);
            if (job) {
              job.duration_seconds = durationSeconds;
              persist();
              return { lastInsertRowid: id, changes: 1 };
            }
            return { lastInsertRowid: 0, changes: 0 };
          }

          // INSERT INTO download_history
          if (sqlLower.includes("insert") && sqlLower.includes("download_history")) {
            const id = historyIdCounter++;
            const [profileId, remoteFilename, remoteMtime, localPath] = params as [
              number,
              string,
              string,
              string,
            ];
            const key = `${profileId}:${remoteFilename}:${remoteMtime}`;
            downloadHistory.set(key, {
              id,
              profile_id: profileId,
              remote_filename: remoteFilename,
              remote_mtime: remoteMtime,
              local_path: localPath,
              downloaded_at: new Date().toISOString(),
            });
            persist();
            return { lastInsertRowid: id, changes: 1 };
          }

          // INSERT INTO release_queue
          if (sqlLower.includes("insert") && sqlLower.includes("release_queue")) {
            const id = releaseQueueIdCounter++;
            // Handles both ReleaseScheduler.addToQueue and calendar migration insert.
            const [profileId, filePath, parsedAirdate, releaseTime] = params as [
              number,
              string,
              string | null,
              string,
            ];
            const createdAt = new Date().toISOString();
            releaseQueue.set(id, {
              id,
              profile_id: profileId,
              file_path: filePath,
              parsed_airdate: parsedAirdate,
              release_time: releaseTime,
              status: sqlLower.includes("'processed'") ? "processed" : "pending",
              created_at: createdAt,
              released_at: null,
              error_message: null,
            });
            persist();
            return { lastInsertRowid: id, changes: 1 };
          }

          // UPDATE release_queue status
          if (sqlLower.includes("update") && sqlLower.includes("release_queue") && sqlLower.includes("set status")) {
            // Supports released/error/confirmed transitions.
            if (sqlLower.includes("where id")) {
              const [arg1, id] = params as [unknown, number];
              const row = releaseQueue.get(id);
              if (!row) return { lastInsertRowid: 0, changes: 0 };

              if (sqlLower.includes("status = 'released'")) {
                row.status = "released";
                row.released_at = String(arg1);
              } else if (sqlLower.includes("status = 'error'")) {
                row.status = "error";
                row.error_message = String(arg1);
              } else if (sqlLower.includes("status = 'confirmed'")) {
                row.status = "confirmed";
                row.released_at = String(arg1);
              }
              persist();
              return { lastInsertRowid: id, changes: 1 };
            }

            // UPDATE by file_path used by addToCalendarForConfirmation
            if (sqlLower.includes("where file_path")) {
              const [filePath] = params as [string];
              let changes = 0;
              for (const row of releaseQueue.values()) {
                if (row.file_path === filePath && row.status === "pending") {
                  row.status = "processed";
                  changes++;
                }
              }
              if (changes > 0) persist();
              return { lastInsertRowid: 0, changes };
            }
          }

          // UPDATE release_queue row replacement (by id)
          if (
            sqlLower.includes("update") &&
            sqlLower.includes("release_queue") &&
            sqlLower.includes("set file_path") &&
            sqlLower.includes("where id")
          ) {
            // Matches ReleaseScheduler.addToQueue({ replaceExisting: true }).
            const [filePath, parsedAirdate, releaseTime, createdAt, id] = params as [
              string,
              string | null,
              string,
              string,
              number,
            ];
            const row = releaseQueue.get(id);
            if (!row) return { lastInsertRowid: 0, changes: 0 };

            row.file_path = filePath;
            row.parsed_airdate = parsedAirdate;
            row.release_time = releaseTime;
            row.status = "pending";
            row.created_at = createdAt;
            row.released_at = null;
            row.error_message = null;
            persist();
            return { lastInsertRowid: id, changes: 1 };
          }

          return { lastInsertRowid: 1, changes: 1 };
        },

        get: (...params: unknown[]) => {
          // SELECT FROM profiles WHERE id = ?
          if (sqlLower.includes("profiles") && sqlLower.includes("where id")) {
            const [id] = params as [number];
            return profiles.get(id);
          }

          // SELECT FROM jobs WHERE id = ?
          if (sqlLower.includes("from jobs") && sqlLower.includes("where id")) {
            const [id] = params as [number];
            return jobs.get(id);
          }

          // SELECT FROM download_history (check if downloaded)
          if (sqlLower.includes("download_history")) {
            const [profileId, remoteFilename, remoteMtime] = params as [number, string, string];
            const key = `${profileId}:${remoteFilename}:${remoteMtime}`;
            return downloadHistory.get(key);
          }

          // release_queue existence checks
          if (sqlLower.includes("from release_queue")) {
            // Used by calendar migration: WHERE file_path LIKE '%' || ? || '%'
            if (sqlLower.includes("file_path") && sqlLower.includes("like")) {
              const [needle] = params as [string];
              const found = Array.from(releaseQueue.values()).some((r) =>
                String((r as any).file_path ?? "").includes(needle)
              );
              return found ? { 1: 1 } : undefined;
            }

            // Used by scheduled dedupe: WHERE profile_id = ? AND parsed_airdate = ?
            if (sqlLower.includes("where profile_id") && sqlLower.includes("parsed_airdate")) {
              const [profileId, parsedAirdate] = params as [number, string];
              const matches = Array.from(releaseQueue.values())
                .filter((r) => {
                  return (
                    Number((r as any).profile_id) === profileId &&
                    String((r as any).parsed_airdate ?? "") === String(parsedAirdate) &&
                    !["error", "cancelled"].includes(String((r as any).status))
                  );
                })
                .sort((a, b) => String((b as any).created_at ?? "").localeCompare(String((a as any).created_at ?? "")));

              const first = matches[0];
              if (!first) return undefined;

              // WHY: Some callers request `SELECT 1`, others request `SELECT id, file_path`.
              if (sqlLower.includes("select id") && sqlLower.includes("file_path")) {
                return { id: (first as any).id, file_path: (first as any).file_path };
              }

              return { 1: 1 };
            }

            // Used by rewrite replacement when parsed_airdate is null.
            if (sqlLower.includes("where profile_id") && sqlLower.includes("parsed_airdate is null")) {
              const [profileId] = params as [number];
              const matches = Array.from(releaseQueue.values())
                .filter((r) => {
                  const parsed = String((r as any).parsed_airdate ?? "");
                  return (
                    Number((r as any).profile_id) === profileId &&
                    (parsed === "" || parsed.toLowerCase() === "null") &&
                    !["released", "confirmed", "cancelled", "error"].includes(String((r as any).status))
                  );
                })
                .sort((a, b) => String((b as any).created_at ?? "").localeCompare(String((a as any).created_at ?? "")));

              const first = matches[0];
              if (!first) return undefined;

              if (sqlLower.includes("select id") && sqlLower.includes("file_path")) {
                return { id: (first as any).id, file_path: (first as any).file_path };
              }

              return { 1: 1 };
            }
          }

          return undefined;
        },

        all: (..._params: unknown[]) => {
          const params = _params;
          // SELECT FROM profiles
          if (sqlLower.includes("from profiles")) {
            let results = Array.from(profiles.values());
            if (sqlLower.includes("where active = 1")) {
              results = results.filter((p) => p.active === 1);
            }
            return results;
          }

          // SELECT FROM jobs
          if (sqlLower.includes("from jobs")) {
            let results = Array.from(jobs.values());

            // Filter by profile_id
            if (sqlLower.includes("where profile_id")) {
              const [profileId] = params as [number];
              results = results.filter((r) => (r as any).profile_id === profileId);
            }

            // Calendar/invoicing date range + completed only
            if (sqlLower.includes("timestamp >=") && sqlLower.includes("timestamp <=") && sqlLower.includes("status = 'completed'")) {
              const [profileId, start, end] = params as [number, string, string];
              results = results.filter((r) => {
                return (
                  (r as any).profile_id === profileId &&
                  String((r as any).timestamp) >= start &&
                  String((r as any).timestamp) <= end &&
                  String((r as any).status) === "completed"
                );
              });
            }

            // Recent jobs limit
            if (sqlLower.includes("order by timestamp desc") && sqlLower.includes("limit")) {
              const [limit] = params as [number];
              results = results
                .slice()
                .sort((a, b) => String((b as any).timestamp).localeCompare(String((a as any).timestamp)))
                .slice(0, limit);
            }

            // Default ordering by timestamp
            if (sqlLower.includes("order by timestamp")) {
              results = results
                .slice()
                .sort((a, b) => String((a as any).timestamp).localeCompare(String((b as any).timestamp)));
            }

            return results;
          }

          // SELECT FROM release_queue
          if (sqlLower.includes("from release_queue")) {
            let results = Array.from(releaseQueue.values());

            // Scheduler pending query: status='pending' AND release_time <= ?
            if (sqlLower.includes("where status = 'pending'") && sqlLower.includes("release_time <=")) {
              const [now] = params as [string];
              results = results.filter((r) => (r as any).status === "pending" && String((r as any).release_time) <= now);
            }

            // Calendar query can include optional profile filter
            if (sqlLower.includes("rq.profile_id") || sqlLower.includes("where 1=1")) {
              if (sqlLower.includes("and rq.profile_id")) {
                const [profileId] = params as [number];
                results = results.filter((r) => (r as any).profile_id === profileId);
              }
            }

            // Attach profile_name if query joins profiles.
            if (sqlLower.includes("join profiles")) {
              results = results.map((r) => {
                const profile = profiles.get(Number((r as any).profile_id));
                return {
                  ...r,
                  profile_name: String((profile as any)?.name ?? ""),
                };
              });
            }

            // Basic ordering
            if (sqlLower.includes("order by")) {
              results = results
                .slice()
                .sort((a, b) => {
                  const aKey = String((a as any).parsed_airdate ?? (a as any).release_time ?? "");
                  const bKey = String((b as any).parsed_airdate ?? (b as any).release_time ?? "");
                  return aKey.localeCompare(bKey);
                });
            }

            return results;
          }

          return [];
        },
      };
    },
    exec: () => { },
    close: () => {
      // WHY: Persist on close to ensure last-second changes survive app shutdown.
      persist();
    },
  };
};

let db: DatabaseInterface | null = null;
let isUsingStub = false;

/**
 * Database schema - embedded to work after bundling.
 */
const SCHEMA_SQL = `
-- Profiles table stores the JSON configuration for each show.
CREATE TABLE IF NOT EXISTS profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  config_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Jobs table stores each processing run for auditing and invoicing.
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL,
  filename TEXT NOT NULL,
  duration_seconds REAL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  error_message TEXT,
  timestamp TEXT NOT NULL DEFAULT (datetime('now')),
  metadata_json TEXT,
  FOREIGN KEY (profile_id) REFERENCES profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_jobs_profile_id ON jobs(profile_id);
CREATE INDEX IF NOT EXISTS idx_jobs_timestamp ON jobs(timestamp);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);

-- Download history for FTP/SFTP idempotency (prevent re-downloading same file).
CREATE TABLE IF NOT EXISTS download_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL,
  remote_filename TEXT NOT NULL,
  remote_mtime TEXT NOT NULL,
  local_path TEXT NOT NULL,
  downloaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (profile_id) REFERENCES profiles(id),
  UNIQUE (profile_id, remote_filename, remote_mtime)
);

CREATE INDEX IF NOT EXISTS idx_download_history_profile ON download_history(profile_id);

-- Invoices table for billing records.
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  total_jobs INTEGER NOT NULL,
  total_duration_seconds REAL NOT NULL,
  amount REAL NOT NULL,
  pdf_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (profile_id) REFERENCES profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_invoices_profile ON invoices(profile_id);
CREATE INDEX IF NOT EXISTS idx_invoices_dates ON invoices(start_date, end_date);
`;

/**
 * Initializes the database schema.
 */
const ensureSchema = (database: DatabaseInterface): void => {
  database.exec(SCHEMA_SQL);
};

/**
 * Returns the singleton database connection.
 * Creates and initializes the connection on first call.
 * Falls back to in-memory stub if native module unavailable.
 */
export const getConnection = (): DatabaseInterface => {
  if (db) {
    return db;
  }

  if (Database) {
    try {
      const dbPath = path.join(app.getPath("userData"), "bridge.sqlite");
      db = new Database(dbPath) as unknown as DatabaseInterface;
      console.log("[Database] Connected to SQLite at:", dbPath);

      // Run migrations instead of direct schema creation
      // This ensures database is always up to date with the latest schema
      runMigrations(db);

      return db;
    } catch (err) {
      // The native part loads on first use, so a blocked or missing file lands here too.
      loadError = err instanceof Error ? err : new Error(String(err));
      console.error("[Database] Failed to open database:", err);
    }
  }

  // Fall back to stub database
  db = createStubDb();
  isUsingStub = true;
  console.warn(
    "[Database] Using stub database (better-sqlite3 unavailable). This mode is for development/fallback and may not support all queries."
  );
  console.warn(
    "[Database] To enable persistence, install Visual Studio Build Tools with Windows SDK and run 'npm run rebuild'"
  );
  return db;
};

/**
 * Closes the database connection.
 * Should be called on app quit.
 */
export const closeConnection = (): void => {
  if (db) {
    db.close();
    db = null;
  }
};

/**
 * Returns whether the database is using the stub implementation.
 */
export const isStubDatabase = (): boolean => {
  return isUsingStub;
};

/**
 * Returns the error that kept the real database from loading or opening, if any.
 */
export const getDatabaseLoadError = (): Error | null => {
  return loadError;
};
