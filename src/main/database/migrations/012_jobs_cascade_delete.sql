-- Migration 012: Restore ON DELETE CASCADE on jobs.profile_id
--
-- WHY: Migration 001 created jobs with `FOREIGN KEY (profile_id) REFERENCES
-- profiles(id) ON DELETE CASCADE`. Migration 006 recreated the jobs table to
-- fix a columns mismatch but dropped the CASCADE clause by mistake. The
-- result: deleting any profile that has jobs fails with `SqliteError:
-- FOREIGN KEY constraint failed`, because better-sqlite3 enforces foreign
-- keys by default (PRAGMA foreign_keys = ON).
--
-- This migration rebuilds jobs with the intended cascade so profile deletion
-- cleans up its run history atomically, matching every other profile-owned
-- table (download_history, invoices, release_queue, calendar_entries).

BEGIN;

CREATE TABLE jobs_v3 (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id       INTEGER NOT NULL,
  filename         TEXT    NOT NULL DEFAULT '',
  duration_seconds REAL,
  status           TEXT    NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  error_message    TEXT,
  timestamp        TEXT    NOT NULL DEFAULT (datetime('now')),
  metadata_json    TEXT,
  FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
);

INSERT INTO jobs_v3 (id, profile_id, filename, duration_seconds, status, error_message, timestamp, metadata_json)
SELECT id, profile_id, filename, duration_seconds, status, error_message, timestamp, metadata_json
FROM jobs;

DROP TABLE jobs;
ALTER TABLE jobs_v3 RENAME TO jobs;

CREATE INDEX IF NOT EXISTS idx_jobs_profile_id ON jobs(profile_id);
CREATE INDEX IF NOT EXISTS idx_jobs_timestamp  ON jobs(timestamp);
CREATE INDEX IF NOT EXISTS idx_jobs_status     ON jobs(status);

COMMIT;
