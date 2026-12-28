-- Migration 006: Normalize jobs table schema to match application code
--
-- WHY: Migration 001 created the jobs table with legacy column names that do not
-- match what jobRepo.ts expects. The mismatch causes every createJob() call to throw
-- "no such column: filename" on the real SQLite connection, silently forcing the app
-- to fall back to the stub in-memory database with no real persistence.
--
-- Old schema (migration 001):
--   id, profile_id, profile_name, source_file, output_file, status, timestamp, error
--
-- Required schema (jobRepo.ts):
--   id, profile_id, filename, duration_seconds, status, error_message, timestamp, metadata_json
--
-- This migration recreates the table with the correct schema and preserves all
-- existing rows, mapping old column names to the new ones.

-- WHY: Wrap the entire table swap in a transaction so that a failure mid-way
-- (e.g., after DROP but before RENAME) does not leave the database without a jobs table.
BEGIN;

-- Step 1: Create the corrected jobs table under a temporary name
CREATE TABLE jobs_v2 (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id      INTEGER NOT NULL,
  filename        TEXT    NOT NULL DEFAULT '',
  duration_seconds REAL,
  -- WHY: Enforce the valid status set so the UI never shows an "UNKNOWN" badge
  status          TEXT    NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  error_message   TEXT,
  timestamp       TEXT    NOT NULL DEFAULT (datetime('now')),
  metadata_json   TEXT,
  FOREIGN KEY (profile_id) REFERENCES profiles(id)
);

-- Step 2: Copy all existing rows, mapping old column names to the new schema.
-- WHY: source_file held the source audio path; we store it as filename so existing
-- job history remains visible in the UI and on the dashboard.
-- WHY: Legacy status strings ('success', 'done', etc.) are normalised to the current
-- set so the CHECK constraint above does not reject historical rows.
INSERT INTO jobs_v2 (id, profile_id, filename, duration_seconds, status, error_message, timestamp, metadata_json)
SELECT
  id,
  profile_id,
  COALESCE(source_file, '') AS filename,
  NULL                      AS duration_seconds,
  CASE
    WHEN LOWER(COALESCE(status, '')) IN ('completed', 'complete', 'success', 'done') THEN 'completed'
    WHEN LOWER(COALESCE(status, '')) IN ('failed',    'fail',    'error')             THEN 'failed'
    WHEN LOWER(COALESCE(status, '')) IN ('processing','running', 'in_progress')       THEN 'processing'
    ELSE 'pending'
  END                       AS status,
  error                     AS error_message,
  COALESCE(timestamp, datetime('now'))                                                AS timestamp,
  NULL                      AS metadata_json
FROM jobs;

-- Step 3: Swap in the new table
DROP TABLE jobs;
ALTER TABLE jobs_v2 RENAME TO jobs;

-- Step 4: Restore indexes (the old ones were dropped with the table above)
CREATE INDEX IF NOT EXISTS idx_jobs_profile_id ON jobs(profile_id);
CREATE INDEX IF NOT EXISTS idx_jobs_timestamp  ON jobs(timestamp);
CREATE INDEX IF NOT EXISTS idx_jobs_status     ON jobs(status);

COMMIT;
