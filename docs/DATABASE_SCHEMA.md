# Database Schema

Airchain uses SQLite for local data persistence via `better-sqlite3`.

## Database Location

- **Windows:** `%APPDATA%/airchain-radio/bridge.sqlite`
- **macOS:** `~/Library/Application Support/airchain-radio/bridge.sqlite`
- **Linux:** `~/.config/airchain-radio/bridge.sqlite`

---

## Tables

### profiles

Stores show profile configurations.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | Unique identifier |
| `name` | TEXT | NOT NULL | Profile display name |
| `active` | INTEGER | NOT NULL DEFAULT 1 | 1=active, 0=inactive |
| `config_json` | TEXT | NOT NULL | JSON blob with full configuration |
| `created_at` | TEXT | NOT NULL DEFAULT (datetime('now')) | Creation timestamp |
| `updated_at` | TEXT | NOT NULL DEFAULT (datetime('now')) | Last update timestamp |

**config_json structure:**
```json
{
  "source": { "type": "folder", "path": "...", "filePattern": "..." },
  "audio": { "trim": {...}, "normalization": {...}, "compression": {...}, "eq": {...}, "chainOrder": [...] },
  "metadata": { "parserRegex": "...", "map": {...}, "cart": {...} },
  "export": { "path": "...", "format": "wav" },
  "promo": { "enabled": false, "suffix": "_PROMO" }
}
```

---

### jobs

Stores processing job history for auditing and invoicing.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | Unique identifier |
| `profile_id` | INTEGER | NOT NULL, FOREIGN KEY | Associated profile |
| `filename` | TEXT | NOT NULL | Original filename |
| `duration_seconds` | REAL | | Output duration in seconds |
| `status` | TEXT | NOT NULL, CHECK | 'pending', 'processing', 'completed', 'failed' |
| `error_message` | TEXT | | Error details if failed |
| `timestamp` | TEXT | NOT NULL DEFAULT (datetime('now')) | Job timestamp |
| `metadata_json` | TEXT | | Additional metadata (JSON) |

**Indexes:**
- `idx_jobs_profile_id` on `profile_id`
- `idx_jobs_timestamp` on `timestamp`
- `idx_jobs_status` on `status`

---

### download_history

Tracks FTP/SFTP downloads for idempotency.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | Unique identifier |
| `profile_id` | INTEGER | NOT NULL, FOREIGN KEY | Associated profile |
| `remote_filename` | TEXT | NOT NULL | Filename on remote server |
| `remote_mtime` | TEXT | NOT NULL | Remote file modification time |
| `local_path` | TEXT | NOT NULL | Local download path |
| `downloaded_at` | TEXT | NOT NULL DEFAULT (datetime('now')) | Download timestamp |

**Constraints:**
- UNIQUE (`profile_id`, `remote_filename`, `remote_mtime`)

**Indexes:**
- `idx_download_history_profile` on `profile_id`

---

### promo_tag_reviews

One row per promo tag mix: what was measured, the automated review's verdict,
and what finally happened to the promo (migration 016). The review decides
whether an auto-approve profile's promo is approved or held for a person; see
`src/main/services/promoMixReview.ts`.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | Unique identifier |
| `profile_id` | INTEGER | NOT NULL, FOREIGN KEY | Associated profile |
| `filename` | TEXT | NOT NULL | Source promo filename |
| `verdict` | TEXT | NOT NULL | `pass` or `flag` |
| `outcome` | TEXT | NOT NULL | `auto_approved`, `pending`, `approved`, `rejected` |
| `cue_source` | TEXT | NOT NULL | `auto`, `fixed`, `manual`, `fallback` |
| `cue_before_eof_sec` | REAL | | End of speech to end of file (detected cues only) |
| `promo_duration_sec` | REAL | | Promo length before mixing |
| `review_json` | TEXT | NOT NULL | Full review: every check plus the measurements |
| `created_at` | TEXT | NOT NULL DEFAULT (datetime('now')) | When the mix was reviewed |

Only rows with outcome `auto_approved` or `approved` form a show's baseline for
the cue-history and promo-length checks. `release_queue.tag_review_id` links a
queued promo to its review so the To Do page can show why it was held.

**Indexes:**
- `idx_promo_tag_reviews_profile` on (`profile_id`, `id` DESC)

---

### invoices

Stores generated invoice records.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | Unique identifier |
| `profile_id` | INTEGER | NOT NULL, FOREIGN KEY | Associated profile |
| `start_date` | TEXT | NOT NULL | Billing period start |
| `end_date` | TEXT | NOT NULL | Billing period end |
| `total_jobs` | INTEGER | NOT NULL | Number of jobs in period |
| `total_duration_seconds` | REAL | NOT NULL | Total audio duration |
| `amount` | REAL | NOT NULL | Invoice amount |
| `pdf_path` | TEXT | | Path to generated PDF |
| `created_at` | TEXT | NOT NULL DEFAULT (datetime('now')) | Creation timestamp |

**Indexes:**
- `idx_invoices_profile` on `profile_id`
- `idx_invoices_dates` on `start_date, end_date`

---

## Example Queries

### Get all active profiles
```sql
SELECT id, name, config_json 
FROM profiles 
WHERE active = 1 
ORDER BY name;
```

### Get recent failed jobs
```sql
SELECT j.*, p.name as profile_name
FROM jobs j
JOIN profiles p ON j.profile_id = p.id
WHERE j.status = 'failed'
ORDER BY j.timestamp DESC
LIMIT 10;
```

### Get job stats for a month
```sql
SELECT 
  COUNT(*) as total_jobs,
  SUM(duration_seconds) as total_duration,
  SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed,
  SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed
FROM jobs
WHERE profile_id = ?
  AND timestamp >= '2025-01-01'
  AND timestamp < '2025-02-01';
```

### Check if file was already downloaded
```sql
SELECT id FROM download_history
WHERE profile_id = ?
  AND remote_filename = ?
  AND remote_mtime = ?;
```

---

## Repository Functions

The database is accessed via repository functions in `src/main/database/repositories/`:

| Repository | Functions |
|------------|-----------|
| `profileRepo` | `getAllProfiles`, `getActiveProfiles`, `getProfileById`, `createProfile`, `updateProfile`, `saveProfile`, `deleteProfile`, `toggleProfileActive` |
| `jobRepo` | `createJob`, `updateJobStatus`, `updateJobDuration`, `getJobById`, `getJobsByProfileId`, `getJobsByDateRange`, `getRecentJobs`, `getJobsByStatus`, `getJobStats` |
| `historyRepo` | `recordDownload`, `hasBeenDownloaded`, `getDownloadHistory`, `getHistoryByProfileId`, `pruneOldHistory` |

---

## Migrations

Currently, the schema is applied on startup via `schema.sql`. Future versions may include migration support for schema changes.

To reset the database, delete the `bridge.sqlite` file. It will be recreated on next startup.
