-- Migration 010: Promo workflow state machine
-- Created: 2026-04-18
--
-- Adds a per-row state machine for promo files so users can verify
-- auto-tagged mixes (or place cues manually) before release.
--
-- New columns:
--   tagging_state      NULL for non-promos. For promos:
--                      'auto_pending'          — captured, auto mix queued
--                      'awaiting_verification' — mix complete, user must approve
--                      'manual_pending'        — user must place the tag cue
--                      'approved'              — release scheduler may proceed
--                      'rejected'              — legacy/audit only; items that
--                                                were rejected transition to
--                                                'manual_pending' immediately
--   tagged_file_path   Path to the mixed output (NULL until auto mix runs)
--   original_file_path Immutable path to the raw promo so rejects can revert
--
-- Existing promo rows seed as 'approved' so in-flight releases continue.
-- Non-promo rows remain NULL (filtered out of promo-workflow queries).

ALTER TABLE release_queue ADD COLUMN tagging_state TEXT;
ALTER TABLE release_queue ADD COLUMN tagged_file_path TEXT;
ALTER TABLE release_queue ADD COLUMN original_file_path TEXT;

-- Seed existing promo rows to 'approved' to avoid blocking in-flight items.
UPDATE release_queue
SET tagging_state = 'approved'
WHERE is_promo = 1 AND tagging_state IS NULL;

-- Index for the most common query: "promos waiting on user action".
CREATE INDEX IF NOT EXISTS idx_release_queue_tagging_state
  ON release_queue(tagging_state)
  WHERE tagging_state IS NOT NULL;
