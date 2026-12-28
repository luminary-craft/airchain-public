/**
 * Pure helpers for the Calendar "Diagnose" panel.
 *
 * Kept separate from engineHandlers.ts so the day-scoping rule can be unit
 * tested without an Electron/IPC/database harness.
 */
import { extractAirdate, parseFilenameTokens } from "../engine/fileTokenUtils";

/** A download_history row as selected by the diagnose handler. */
export interface DownloadHistoryRow {
  remote_filename: string;
  remote_mtime: string;
  source_type: string;
  downloaded_at: string;
}

/**
 * Selects the download_history rows belonging to one calendar day.
 *
 * WHY airdate and not downloaded_at: syndicated shows are delivered days
 * ahead — the file for Thursday the 30th was downloaded on Friday the 24th.
 * Filtering on downloaded_at would answer "what did the poller fetch on this
 * date", which is not the question the Diagnose panel is asked. The operator
 * wants "what do we have for THIS airdate", so the day is taken from the
 * filename tokens, the same way the calendar and release queue derive it.
 *
 * WHY rows with no parsable airdate are dropped: a filename that doesn't match
 * the profile's pattern has no knowable airdate, so claiming it for the
 * selected day would recreate the very bug this function fixes — showing
 * unrelated files as if they belonged to the day.
 *
 * Duplicate filenames are all retained: a re-download produces a second row,
 * and each attempt is evidence when diagnosing a stuck or repeated ingest.
 *
 * @param rows        - download_history rows for one profile
 * @param filePattern - profile.source.filePattern (regex with year/month/day groups)
 * @param dateStr     - the selected day as YYYY-MM-DD
 * @returns the subset of `rows` whose parsed airdate is `dateStr`; never throws
 */
export function filterHistoryByAirdate(
  rows: DownloadHistoryRow[],
  filePattern: string,
  dateStr: string
): DownloadHistoryRow[] {
  // An empty/invalid pattern yields no tokens for any row. parseFilenameTokens
  // already swallows bad regexes, so this stays total rather than throwing and
  // blanking the whole panel.
  if (!filePattern || !dateStr) return [];

  return rows.filter((r) => {
    const airdate = extractAirdate(parseFilenameTokens(r.remote_filename, filePattern));
    return airdate === dateStr;
  });
}
