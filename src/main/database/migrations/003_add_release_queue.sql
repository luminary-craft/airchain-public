-- Migration 003: Add release queue for Hold & Release system
-- Created: 2026-01-21
--
-- Description:
-- Adds release_queue table to manage files that should be held and released
-- at a specific time (e.g., shows downloaded days in advance)
--
-- This enables:
-- - Downloading shows ahead of schedule
-- - Processing early (reduce load at airtime)
-- - Automatic release at scheduled time
-- - Tracking release status

CREATE TABLE IF NOT EXISTS release_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL,
  file_path TEXT NOT NULL,
  parsed_airdate TEXT, -- ISO date parsed from filename (e.g., "2025-01-25")
  release_time TEXT NOT NULL, -- ISO datetime when to release (e.g., "2025-01-25T07:55:00Z")
  status TEXT DEFAULT 'pending', -- pending, released, error, cancelled
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  released_at TEXT,
  error_message TEXT,
  FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_release_queue_status ON release_queue(status);
CREATE INDEX IF NOT EXISTS idx_release_queue_release_time ON release_queue(release_time);
CREATE INDEX IF NOT EXISTS idx_release_queue_profile ON release_queue(profile_id);
