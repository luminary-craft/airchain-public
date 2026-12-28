-- Migration 005: Normalize calendar dates on release_queue
--
-- HISTORY: This migration originally also backfilled release_queue from
-- completed jobs, referencing jobs.filename. That column only exists after
-- migration 006 normalizes the legacy 001 jobs schema (source_file -> filename),
-- so on any database built purely from migrations (fresh installs), the old
-- statement failed at prepare time ("no such column: j.filename") and aborted
-- the whole migration chain. Databases that already recorded 005 are unaffected
-- by this edit; the backfill now lives in 013_backfill_calendar_from_jobs.sql,
-- which runs after the schema is normalized and is idempotent.

-- Update any queue entries that don't have proper dates to use their creation date
UPDATE release_queue
SET parsed_airdate = date(created_at)
WHERE parsed_airdate IS NULL OR parsed_airdate = '';
