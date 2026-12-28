-- Migration 014: Remove phantom release_queue rows created by job backfills
--
-- WHY: Migration 013 (and originally 005) backfilled release_queue from
-- completed jobs. That made sense when the queue was young, but on a mature
-- database the guard (file_path = jobs.filename) never matches because real
-- queue rows store full paths while jobs store bare filenames — so 013
-- re-inserted a phantom "processed" row for every completed job in the
-- retention window, dated by PROCESSING time (jobs.timestamp), not airdate.
-- Symptoms: shows appearing on the wrong calendar day, stuck amber
-- "processed" forever, and promos counted as programs.
--
-- Deletion signature: the backfill INSERT copies jobs.timestamp verbatim into
-- created_at, release_time, AND released_at — three millisecond-identical
-- values. No organic flow produces this: addToQueue leaves released_at NULL,
-- and the scheduler sets released_at at actual release time, which always
-- differs from release_time. Bare (path-less) file_path narrows it further.
DELETE FROM release_queue
WHERE status = 'processed'
  AND released_at IS NOT NULL
  AND released_at = release_time
  AND created_at = release_time
  AND file_path NOT LIKE '%/%'
  AND file_path NOT LIKE '%\%';
