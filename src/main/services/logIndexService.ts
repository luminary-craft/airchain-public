/**
 * Log Index Service - Import, cache, and query automation system air logs.
 *
 * This is the middle layer of the three-layer architecture:
 *   Parser → [Index] → Generator
 *
 * Responsibilities:
 * - Scan a directory for log files and import new/changed ones
 * - Cache parsed entries in SQLite (air_log table) for fast queries
 * - Detect staleness via file mtime tracking (air_log_imports table)
 * - Provide query methods for report generators
 *
 * WHY caching: Parsing binary .OUT files is CPU-intensive. Caching in SQLite
 * makes subsequent queries instant and supports date-range queries without
 * re-parsing every file.
 */
import fs from "node:fs";
import path from "node:path";
import type {
  AirLogEntry,
  ImportResult,
  ImportStatus,
} from "../../shared/reportTypes";
import { getParser } from "./parsers/parserRegistry";
import {
  reimportFile,
  queryAirLogByCartId,
  queryAirLogByTitle,
  queryAirLogByCategory,
  getImportMtime,
  getImportStatus as getImportStatusFromDb,
} from "../database/repositories/reportRepo";
import { getProfileById } from "../database/repositories/profileRepo";

export class LogIndexService {
  /**
   * Scans a directory for log files and imports new or changed ones.
   *
   * Skips today's file (live log protection — the automation system is still
   * writing to it) and files whose mtime hasn't changed since last import.
   *
   * @param logDir - Absolute path to the directory containing log files
   * @param parserType - Automation system name (e.g. "iMediaTouch")
   * @returns Import statistics
   */
  importLogs(logDir: string, parserType: string): ImportResult {
    const parser = getParser(parserType);
    const warnings: string[] = [];
    let filesImported = 0;
    let entriesAdded = 0;
    let filesSkipped = 0;

    // Validate directory exists
    if (!fs.existsSync(logDir)) {
      return {
        filesImported: 0,
        entriesAdded: 0,
        filesSkipped: 0,
        warnings: [`Log directory does not exist: "${logDir}"`],
      };
    }

    // Scan for files with matching extensions
    const files = fs.readdirSync(logDir).filter((f) => {
      const ext = path.extname(f).toUpperCase();
      return parser.fileExtensions.includes(ext);
    });

    // "Today" as local date — not UTC — to avoid timezone-related
    // false positives when running late in the evening.
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

    for (const file of files) {
      const filePath = path.join(logDir, file);
      const fileDate = parser.parseDateFromFilename(file);

      if (!fileDate) {
        warnings.push(`Cannot parse date from filename "${file}", skipping`);
        continue;
      }

      // Skip today's file — it's still being written by the automation system
      if (fileDate === today) {
        filesSkipped++;
        continue;
      }

      // Check staleness via mtime comparison
      const stat = fs.statSync(filePath);
      const fileMtime = stat.mtime.toISOString();
      const storedMtime = getImportMtime(filePath);

      if (storedMtime === fileMtime) {
        filesSkipped++;
        continue;
      }

      // Parse the file
      const result = parser.parseFile(filePath, fileDate);
      warnings.push(...result.warnings);

      // Atomic re-import: delete old entries → insert new → upsert import record
      // WHY atomic: a partial re-import (delete without insert) loses data.
      reimportFile(file, filePath, fileMtime, result.entries, parser.systemName);

      filesImported++;
      entriesAdded += result.entries.length;
    }

    if (filesImported > 0) {
      console.log(
        `[LogIndex] Imported ${filesImported} file(s), ${entriesAdded} entries from "${logDir}"`
      );
    }

    return { filesImported, entriesAdded, filesSkipped, warnings };
  }

  /**
   * Queries air log entries for a specific profile.
   *
   * Uses two matching strategies in priority order:
   * 1. Primary: billingCartId exact match on cart_id column
   * 2. Fallback: showName fuzzy (LIKE) match on title column
   *
   * WHY fallback: Not all profiles have a billingCartId set, and some shows
   * may have been reassigned to a different cart. Title match catches those.
   *
   * @param profileId - ID of the profile to query for
   * @param startDate - YYYY-MM-DD inclusive start date
   * @param endDate - YYYY-MM-DD inclusive end date
   */
  queryByProfile(
    profileId: number,
    startDate: string,
    endDate: string
  ): AirLogEntry[] {
    const [start, end] = this.normalizeDateRange(startDate, endDate);

    const profile = getProfileById(profileId);
    if (!profile) {
      console.warn(`[LogIndex] Profile ${profileId} not found`);
      return [];
    }

    // Primary match: cart ID
    if (profile.billingCartId) {
      const entries = queryAirLogByCartId(profile.billingCartId, start, end);
      if (entries.length > 0) return entries;
    }

    // Fallback match: show name
    const showName = profile.showName || profile.name;
    if (showName) {
      return queryAirLogByTitle(showName, start, end);
    }

    return [];
  }

  /**
   * Queries air log entries by category code and date range.
   * Used for station-wide reports (e.g. all PRG entries, all MUS entries).
   */
  queryByCategory(
    category: string,
    startDate: string,
    endDate: string
  ): AirLogEntry[] {
    const [start, end] = this.normalizeDateRange(startDate, endDate);
    return queryAirLogByCategory(category, start, end);
  }

  /** Returns current import status for the UI. */
  getImportStatus(): ImportStatus {
    return getImportStatusFromDb();
  }

  /**
   * Normalizes a date range, swapping if inverted.
   * WHY: Defensive for UI input mistakes — a swapped range should still work
   * rather than returning empty results.
   */
  private normalizeDateRange(
    startDate: string,
    endDate: string
  ): [string, string] {
    if (startDate > endDate) {
      return [endDate, startDate];
    }
    return [startDate, endDate];
  }
}
