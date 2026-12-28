-- Migration 001: Initial Schema
-- This creates all the tables your app currently uses.
-- Think of this as a "snapshot" of your database structure.

-- ============================================
-- Migration Tracking Table
-- This table keeps track of which migrations have been run
-- ============================================
CREATE TABLE IF NOT EXISTS migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  applied_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- ============================================
-- Profiles Table
-- Stores your audio processing profiles (shows)
-- ============================================
CREATE TABLE IF NOT EXISTS profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  active INTEGER DEFAULT 0,
  config_json TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_profiles_active ON profiles(active);

-- ============================================
-- Jobs Table
-- Keeps history of all audio processing jobs
-- ============================================
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL,
  profile_name TEXT,
  source_file TEXT,
  output_file TEXT,
  status TEXT,
  timestamp TEXT DEFAULT CURRENT_TIMESTAMP,
  error TEXT,
  FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_jobs_profile ON jobs(profile_id);
CREATE INDEX IF NOT EXISTS idx_jobs_timestamp ON jobs(timestamp DESC);

-- ============================================
-- Download History Table
-- Tracks files downloaded from FTP/SFTP servers.
-- NOTE: Uses remote_filename + remote_mtime (not remote_path/modification_time)
-- to match the column names expected by historyRepo.ts.
-- ============================================
CREATE TABLE IF NOT EXISTS download_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL,
  remote_filename TEXT NOT NULL,
  remote_mtime TEXT NOT NULL,
  local_path TEXT NOT NULL,
  downloaded_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE,
  UNIQUE(profile_id, remote_filename, remote_mtime)
);

CREATE INDEX IF NOT EXISTS idx_history_profile ON download_history(profile_id);

-- ============================================
-- Invoices Table
-- Tracks invoice generation for billing
-- ============================================
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number TEXT NOT NULL UNIQUE,
  profile_id INTEGER NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  total_hours REAL,
  hourly_rate REAL,
  total_amount REAL,
  pdf_path TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_invoices_profile ON invoices(profile_id);
CREATE INDEX IF NOT EXISTS idx_invoices_dates ON invoices(start_date, end_date);
