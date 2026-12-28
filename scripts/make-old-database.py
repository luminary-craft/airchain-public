"""Writes a database like the ones early 2026 test versions of Airchain left behind (used by test-install.ps1)."""
import os, sqlite3, sys

path = sys.argv[1]
os.makedirs(os.path.dirname(path), exist_ok=True)
db = sqlite3.connect(path)
db.executescript("""
CREATE TABLE migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, applied_at TEXT NOT NULL);
CREATE TABLE profiles (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, config_json TEXT);
CREATE TABLE jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER, filename TEXT, status TEXT, timestamp TEXT);
""")
for name in ("001_initial_schema", "002_add_schedule_to_profiles", "003_add_release_queue", "004_add_show_info", "005_add_processed_to_calendar"):
    db.execute("INSERT INTO migrations (name, applied_at) VALUES (?, '2026-02-01')", (name,))
db.commit()
db.close()
