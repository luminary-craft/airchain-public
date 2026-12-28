-- Migration 016: automated review of promo tag mixes
-- Created: 2026-11-19
--
-- One row per tag mix, written the moment the mix finishes. Holds what was
-- measured (cue, durations, levels), the automated verdict, and what finally
-- happened to the promo.
--
-- WHY a table and not just a column on release_queue: promos on the
-- "immediate" release strategy that pass review never get a release_queue row
-- at all, yet their cue points are exactly the history the next review needs
-- to compare against.
--
-- Columns:
--   verdict             'pass' | 'flag'   — the automated review's decision
--   outcome             'auto_approved'   — passed review on an auto-approve profile
--                       'pending'         — waiting for a person on the To-Do page
--                       'approved'        — a person approved it
--                       'rejected'        — a person rejected it (cue was wrong)
--   cue_source          'auto' | 'fixed' | 'manual' | 'fallback'
--   cue_before_eof_sec  seconds from end of speech to end of file (auto cues
--                       only); the per-show baseline for the cue-history check
--   promo_duration_sec  promo length before mixing; baseline for the
--                       promo-length check (a fixed cue only fits a promo of
--                       the usual length)
--   review_json         full TagReview (checks + measurements) for display/audit
CREATE TABLE IF NOT EXISTS promo_tag_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL,
  filename TEXT NOT NULL,
  verdict TEXT NOT NULL,
  outcome TEXT NOT NULL,
  cue_source TEXT NOT NULL,
  cue_before_eof_sec REAL,
  promo_duration_sec REAL,
  review_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
);

-- History lookups are always "latest N for this profile".
CREATE INDEX IF NOT EXISTS idx_promo_tag_reviews_profile
  ON promo_tag_reviews (profile_id, id DESC);

-- Links a queued promo to its review so the To-Do page can show why it was
-- flagged, and so approve/reject can record the human outcome. NULL for
-- non-promos, manual-cue promos, and rows queued before this migration.
ALTER TABLE release_queue ADD COLUMN tag_review_id INTEGER;
