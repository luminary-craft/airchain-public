/**
 * Download History Repository - Tracks FTP/SFTP downloads for idempotency.
 * Prevents re-downloading the same file on subsequent polling cycles.
 */
import type { IDownloadHistory } from "../../../shared/types";
import { getConnection } from "../connection";

interface HistoryRow {
  id: number;
  profile_id: number;
  remote_filename: string;
  remote_mtime: string;
  local_path: string;
  downloaded_at: string;
}

/**
 * Converts a database row to an IDownloadHistory object.
 */
const rowToHistory = (row: HistoryRow): IDownloadHistory => ({
  id: row.id,
  profileId: row.profile_id,
  remoteFilename: row.remote_filename,
  remoteMtime: row.remote_mtime,
  localPath: row.local_path,
  downloadedAt: row.downloaded_at,
});

/**
 * Records a new download in the history.
 */
export const recordDownload = (
  profileId: number,
  remoteFilename: string,
  remoteMtime: string,
  localPath: string,
  sourceType: "main" | "promo" = "main"
): number => {
  const db = getConnection();
  const stmt = db.prepare(
    `INSERT OR REPLACE INTO download_history
     (profile_id, remote_filename, remote_mtime, local_path, source_type)
     VALUES (?, ?, ?, ?, ?)`
  );
  const result = stmt.run(profileId, remoteFilename, remoteMtime, localPath, sourceType);
  return result.lastInsertRowid;
};

/**
 * Checks if a file with the same mtime has already been downloaded.
 * Returns true if the file should be skipped.
 */
export const hasBeenDownloaded = (
  profileId: number,
  remoteFilename: string,
  remoteMtime: string
): boolean => {
  const db = getConnection();
  const row = db
    .prepare(
      `SELECT id FROM download_history 
       WHERE profile_id = ? AND remote_filename = ? AND remote_mtime = ?`
    )
    .get(profileId, remoteFilename, remoteMtime);
  return row !== undefined;
};

/**
 * Gets the download history for a specific file.
 */
export const getDownloadHistory = (
  profileId: number,
  remoteFilename: string
): IDownloadHistory | null => {
  const db = getConnection();
  const row = db
    .prepare(
      `SELECT * FROM download_history 
       WHERE profile_id = ? AND remote_filename = ?
       ORDER BY downloaded_at DESC LIMIT 1`
    )
    .get(profileId, remoteFilename) as HistoryRow | undefined;
  return row ? rowToHistory(row) : null;
};

/**
 * Gets all download history for a profile.
 */
export const getHistoryByProfileId = (profileId: number): IDownloadHistory[] => {
  const db = getConnection();
  const rows = db
    .prepare("SELECT * FROM download_history WHERE profile_id = ? ORDER BY downloaded_at DESC")
    .all(profileId) as HistoryRow[];
  return rows.map(rowToHistory);
};

/**
 * Clears download history older than the specified number of days.
 */
export const pruneOldHistory = (daysOld: number = 90): number => {
  const db = getConnection();
  const stmt = db.prepare(
    `DELETE FROM download_history 
     WHERE downloaded_at < datetime('now', '-' || ? || ' days')`
  );
  const result = stmt.run(daysOld);
  return result.changes;
};

/**
 * Loads the full download history for a profile into two in-memory Sets for O(1) lookup.
 *
 * WHY this exists: the original hasBeenDownloaded() / getDownloadHistory() functions each
 * issue one SQL query per remote file during a poll. When a server lists 50+ matching files,
 * that produces 50+ sequential DB round-trips before a single download begins.
 *
 * Calling loadHistoryBatch() once before the per-file loop converts all subsequent checks
 * to O(1) Set.has() lookups against data already in memory.
 *
 * @returns
 *   byFilenameAndMtime – "filename\0mtime" keys for the default / newest_only strategies
 *                        (skip if same filename AND same mtime were seen before)
 *   byFilename         – filename-only keys for the not_yet_downloaded strategy
 *                        (skip if filename was ever downloaded, regardless of mtime)
 */
export const loadHistoryBatch = (
  profileId: number,
  sourceType: "main" | "promo" = "main"
): { byFilenameAndMtime: Set<string>; byFilename: Set<string> } => {
  const db = getConnection();

  const rows = db
    .prepare(
      `SELECT remote_filename, remote_mtime
       FROM download_history
       WHERE profile_id = ? AND source_type = ?`
    )
    .all(profileId, sourceType) as Array<{ remote_filename: string; remote_mtime: string }>;

  const byFilenameAndMtime = new Set<string>();
  const byFilename = new Set<string>();

  for (const row of rows) {
    // WHY null byte separator: prevents false collisions where a filename ending happens to
    // equal the start of the adjacent mtime string when concatenated with a simple delimiter.
    byFilenameAndMtime.add(`${row.remote_filename}\0${row.remote_mtime}`);
    byFilename.add(row.remote_filename);
  }

  return { byFilenameAndMtime, byFilename };
};

/**
 * Deletes download history for a specific file so it can be re-downloaded.
 * WHY: When a file is corrupted or needs reprocessing, clearing its history
 * entry allows the FTP poller to pick it up again on the next poll.
 */
export const deleteHistoryByFilename = (profileId: number, filename: string): number => {
  const db = getConnection();
  const stmt = db.prepare("DELETE FROM download_history WHERE profile_id = ? AND remote_filename = ?");
  const result = stmt.run(profileId, filename);
  return result.changes;
};

/**
 * Names of every promo file a show has on record as downloaded.
 * Used to find which remote file a given air date's promo came from.
 */
export const getPromoHistoryFilenames = (profileId: number): string[] => {
  const rows = getConnection()
    .prepare(
      "SELECT DISTINCT remote_filename FROM download_history WHERE profile_id = ? AND source_type = 'promo'"
    )
    .all(profileId) as Array<{ remote_filename: string }>;
  return rows.map((r) => r.remote_filename);
};

/**
 * Forgets that one promo file was downloaded, so the next poll fetches it again.
 * WHY source_type: a main show file can have the same name, and that one must
 * not be downloaded again.
 */
export const deletePromoHistoryByFilename = (profileId: number, filename: string): number =>
  getConnection()
    .prepare(
      "DELETE FROM download_history WHERE profile_id = ? AND source_type = 'promo' AND remote_filename = ?"
    )
    .run(profileId, filename).changes;

/**
 * Deletes download history for a profile filtered by source type.
 * WHY: Allows clearing promo history without touching main file history,
 * so promos can be re-downloaded without re-downloading large main show files.
 */
export const deleteHistoryBySourceType = (
  profileId: number,
  sourceType: "main" | "promo"
): number => {
  const db = getConnection();
  const stmt = db.prepare(
    "DELETE FROM download_history WHERE profile_id = ? AND source_type = ?"
  );
  const result = stmt.run(profileId, sourceType);
  return result.changes;
};

/**
 * Deletes all history for a profile (used when deleting a profile).
 */
export const deleteHistoryByProfileId = (profileId: number): number => {
  const db = getConnection();
  const stmt = db.prepare("DELETE FROM download_history WHERE profile_id = ?");
  const result = stmt.run(profileId);
  return result.changes;
};
