-- 007_air_log_and_reports.sql
-- Adds tables for the Reports & Log Parsing system.

-- Cached parsed entries from automation system air logs.
-- WHY cache: Binary .OUT files take time to parse; caching lets the UI query
-- instantly without re-reading every file on each report generation.
CREATE TABLE IF NOT EXISTS air_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cart_id TEXT NOT NULL,
  title TEXT,
  artist TEXT,
  category TEXT NOT NULL,
  air_date TEXT NOT NULL,         -- YYYY-MM-DD
  scheduled_time TEXT,            -- HH:MM:SS
  actual_time TEXT,               -- HH:MM:SS
  scheduled_duration INTEGER,     -- seconds
  actual_duration INTEGER,        -- seconds
  source_file TEXT NOT NULL,      -- just the filename (e.g. "260102.OUT")
  source_system TEXT NOT NULL,    -- automation system name (e.g. "iMediaTouch")
  imported_at TEXT DEFAULT (datetime('now'))
);

-- Composite index for the most common query: show X aired between date A and B
CREATE INDEX IF NOT EXISTS idx_air_log_cart_date ON air_log(cart_id, air_date);
-- Index for station-wide category queries (music royalties, etc.)
CREATE INDEX IF NOT EXISTS idx_air_log_category_date ON air_log(category, air_date);
-- Index for file-level staleness checks during reimport
CREATE INDEX IF NOT EXISTS idx_air_log_source ON air_log(source_file);

-- Import tracking for staleness detection.
-- WHY: We compare stored file_mtime against the filesystem mtime to decide
-- whether a file needs re-parsing. Avoids re-reading unchanged files every run.
CREATE TABLE IF NOT EXISTS air_log_imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_file TEXT NOT NULL UNIQUE, -- full path for unambiguous lookup
  file_mtime TEXT NOT NULL,         -- ISO datetime of file's last modification
  entry_count INTEGER,
  imported_at TEXT DEFAULT (datetime('now'))
);

-- Generated report records.
-- Stores metadata about every report PDF/CSV that was created so the UI
-- can show report history and allow re-opening past reports.
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report_type TEXT NOT NULL,      -- e.g. "proof-of-airing", "billing", "legacy-invoice"
  profile_id INTEGER,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  file_path TEXT,                 -- path to the generated PDF/CSV on disk
  summary_json TEXT,              -- JSON-encoded ReportSummary for quick display
  profile_name TEXT,              -- denormalized for display after profile deletion
  auto_generated INTEGER DEFAULT 0,  -- 1 if created by scheduler, 0 if user-triggered
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_reports_type ON reports(report_type);
CREATE INDEX IF NOT EXISTS idx_reports_created ON reports(created_at DESC);
