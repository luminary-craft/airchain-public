-- Migration 011: Music library + import mappings
-- Created: 2026-04-19
--
-- Adds the per-track music metadata mirror that PRO compliance reports
-- require. The cartId is the join key between this table and the air log
-- entries already produced by automation log parsers (iMediaTouch, etc.).
--
-- WHY a separate table instead of extending air_log_entries:
--   1. The same cart can air dozens of times — metadata is per-cart, not
--      per-airing. Joining keeps storage proportional to the library size,
--      not the airing count.
--   2. The metadata source (NaturalLog today, Apple Music / Radiologik
--      tomorrow) changes independently of the playout log. Decoupling
--      lets us swap importers without touching the air-log pipeline.
--   3. PRO reports need the latest metadata even for past airings (e.g. a
--      republished ISRC). Storing per-cart means a re-import updates
--      every historical airing automatically via the join.
--
-- license_source is freeform (ASCAP / BMI / SESAC / GMR / SX / etc.) so
-- the schema doesn't need to change as new PROs are added.

CREATE TABLE IF NOT EXISTS music_tracks (
  cart_id          TEXT PRIMARY KEY,
  title            TEXT,
  artist           TEXT,
  composer         TEXT,
  publisher        TEXT,
  isrc             TEXT,
  iswc             TEXT,
  album            TEXT,
  label            TEXT,
  duration_seconds INTEGER,
  -- Comma-separated list of PROs the recording is licensed through
  -- (e.g. "ASCAP,SoundExchange"). NULL = unknown / unmapped.
  license_source   TEXT,
  -- Free-form notes / extra columns the importer kept around for audit
  notes            TEXT,
  imported_at      TEXT DEFAULT (datetime('now')),
  source           TEXT  -- which import file or mapping produced this row
);

CREATE INDEX IF NOT EXISTS idx_music_tracks_isrc   ON music_tracks(isrc);
CREATE INDEX IF NOT EXISTS idx_music_tracks_artist ON music_tracks(artist);

-- ── Saved CSV column mappings ───────────────────────────────────────────
-- One row per known export schema. The header_signature is a hash of the
-- normalized CSV header row so subsequent imports auto-detect the mapping
-- without the user re-doing column assignments.
--
-- column_map is a JSON object: { "Composer Name": "composer", ... }
-- mapping schema fields: cart_id | title | artist | composer | publisher
--                         isrc | iswc | album | label | duration | license_source
CREATE TABLE IF NOT EXISTS music_import_mappings (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  name              TEXT NOT NULL,
  source_system     TEXT,                    -- "NaturalLog", "Radiologik", "custom"
  header_signature  TEXT NOT NULL UNIQUE,    -- sha256 of normalized header
  column_map        TEXT NOT NULL,           -- JSON
  is_default        INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT DEFAULT (datetime('now')),
  last_used_at      TEXT
);

CREATE INDEX IF NOT EXISTS idx_music_import_mappings_sig
  ON music_import_mappings(header_signature);
