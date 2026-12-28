-- 015_weather_deliveries.sql
-- Log of finalized weather recordings, one row per delivery.
-- Coordination only: shows announcers whether the current daypart is done.
-- Deliberately NO announcer identity column (user requirement — whoever is
-- on duty records; nobody is tracked).
CREATE TABLE IF NOT EXISTS weather_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  daypart_key TEXT NOT NULL,          -- 'early'|'midday'|'evening'|'sat-early'|'sat-evening'|'sun-early'
  daypart_date TEXT NOT NULL,         -- YYYY-MM-DD the script COVERS (Sat/Sun date for weekend keys)
  script_text TEXT NOT NULL,          -- what was actually read (post-edit)
  delivered_path TEXT NOT NULL,
  duration_seconds REAL,
  delivered_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- Status lookups are always (daypart_date, daypart_key) → latest row.
CREATE INDEX IF NOT EXISTS idx_weather_deliveries_lookup
  ON weather_deliveries (daypart_date, daypart_key, delivered_at DESC);
