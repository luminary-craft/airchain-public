/**
 * Calendar Service - Tracks processed programs and their release status
 * 
 * Provides calendar-based view of:
 * - Programs that have been downloaded and processed
 * - Programs scheduled for release
 * - Programs that have been released
 * - Programs that failed to process
 */

import { getConnection } from "../database/connection";
import { logger } from "../utils/logger";
import type { IReleaseQueueItem, DayScheduleEntry } from "../../shared/types";
import { findBlockStart, findBlockEnd, getFileDateShiftDays, shiftIsoDate } from "../../shared/scheduleUtils";

interface ReleaseQueueRow {
  id: number;
  profile_id: number;
  file_path: string;
  parsed_airdate: string | null;
  release_time: string;
  status: string;
  created_at: string;
  released_at: string | null;
  error_message: string | null;
  is_promo: number;
  tagging_state?: string | null;
  profile_name: string;
  config_json: string;
}

/**
 * Convert DB row (snake_case) into domain model (camelCase).
 *
 * WHY: better-sqlite3 returns column names exactly as stored in SQLite. Our shared types
 * use camelCase, so we must map to avoid undefined fields (which breaks calendar readiness).
 */
const rowToReleaseQueueItem = (row: ReleaseQueueRow): IReleaseQueueItem => ({
  id: row.id,
  profileId: row.profile_id,
  filePath: row.file_path,
  parsedAirdate: row.parsed_airdate,
  releaseTime: row.release_time,
  status: row.status as IReleaseQueueItem["status"],
  createdAt: row.created_at,
  releasedAt: row.released_at,
  errorMessage: row.error_message,
  isPromo: Boolean(row.is_promo),
});

export interface CalendarDay {
  date: string; // YYYY-MM-DD
  programs: CalendarProgram[];
}

export interface CalendarProgram {
  id: number;
  profileId: number;
  profileName: string;
  filename: string;
  airdate: string; // YYYY-MM-DD
  // WHY: Calendar programs come from release_queue which has more states than the
  // original UI (e.g. confirmed/cancelled). Keeping this union broad prevents
  // losing type safety via `as any`.
  status:
    | "processed"
    | "scheduled" // UI-friendly alias for queued/pending releases
    | "released"
    | "confirmed"
    | "error"
    | "cancelled";
  releaseTime?: string; // ISO datetime
  releasedAt?: string; // ISO datetime
  errorMessage?: string;
  /** True when this release_queue entry was for a promo file */
  isPromo?: boolean;
  /** Full path of the file, for callers that check it still exists on disk. */
  filePath?: string;
  /** Promo tagging state (awaiting_verification, manual_pending, ...), if any. */
  taggingState?: string | null;
}

/**
 * How many days either side of the requested range the query reaches.
 *
 * WHY: a "weekly" show has ONE file whose airdate is one day of its block (say
 * Saturday) but which also covers the other days (Sunday). The row is copied
 * onto those days further down. If the range starts on the Sunday, a query
 * limited to the range never loads Saturday's row, so there is nothing to copy
 * and Sunday wrongly reads "no file yet". A block is at most a week long, so
 * six days of margin always reaches the row; days outside the requested range
 * are dropped again before returning.
 */
const WEEKLY_BLOCK_MARGIN_DAYS = 6;

export class CalendarService {
  /**
   * Get calendar data for a date range
   */
  async getCalendarData(
    profileId?: number,
    startDate?: string,
    endDate?: string
  ): Promise<CalendarDay[]> {
    const db = getConnection();
    
    try {
      let query = `
        SELECT
          rq.*,
          p.name as profile_name,
          p.config_json
        FROM release_queue rq
        JOIN profiles p ON rq.profile_id = p.id
        WHERE 1=1
      `;
      
      const params: any[] = [];
      
      if (profileId) {
        query += ` AND rq.profile_id = ?`;
        params.push(profileId);
      }
      
      if (startDate) {
        // WHY COALESCE: Some processed programs won't have a parsed airdate (e.g. non-dated
        // filenames like "NET News.wav"). In those cases we fall back to release_time.
        //
        // WHY datetime(release_time, 'localtime') instead of just release_time:
        // release_time is stored as a UTC ISO string (via .toISOString()). SQLite's DATE()
        // function interprets ISO strings as UTC, so a file released at 8:26 PM Central
        // (= 02:26 UTC next day) would have DATE(release_time) = the NEXT calendar day.
        // Using the 'localtime' modifier converts the UTC value to the machine's local
        // timezone before extracting the date, keeping calendar placement consistent with
        // what the user sees in the UI (which always displays times in local time).
        // The margin is explained at WEEKLY_BLOCK_MARGIN_DAYS.
        query += ` AND COALESCE(DATE(rq.parsed_airdate), DATE(datetime(rq.release_time, 'localtime'))) >= DATE(?, '-${WEEKLY_BLOCK_MARGIN_DAYS} days')`;
        params.push(startDate);
      }

      if (endDate) {
        // WHY: Keep end-date filtering consistent with the start-date logic above.
        query += ` AND COALESCE(DATE(rq.parsed_airdate), DATE(datetime(rq.release_time, 'localtime'))) <= DATE(?, '+${WEEKLY_BLOCK_MARGIN_DAYS} days')`;
        params.push(endDate);
      }

      // WHY: Order consistently even when parsed_airdate is null.
      query += ` ORDER BY COALESCE(rq.parsed_airdate, datetime(rq.release_time, 'localtime')) ASC, rq.release_time ASC`;
      
      const rows = db.prepare(query).all(...params) as ReleaseQueueRow[];
      
      // Group by date
      const daysMap = new Map<string, CalendarProgram[]>();
      
      for (const row of rows) {
        const item = rowToReleaseQueueItem(row);

        // The show's schedule, read once per row. A broken config_json must
        // never break the calendar, so it degrades to "no schedule".
        let schedule: any = null;
        try {
          schedule = JSON.parse(row.config_json || "{}").schedule ?? null;
        } catch {
          schedule = null;
        }

        // Use parsedAirdate if available, otherwise derive from releaseTime in LOCAL time.
        let date: string;
        if (item.parsedAirdate) {
          // parsed_airdate is already a local YYYY-MM-DD string (extracted from the
          // filename by extractAirdate(), never touched by timezone conversion).
          // The shift moves it to the day the station actually airs the file,
          // for suppliers who date files a day off (see getFileDateShiftDays).
          // Only the calendar's placement moves; release timing is untouched.
          date = shiftIsoDate(item.parsedAirdate, getFileDateShiftDays(schedule));
        } else if (item.releaseTime) {
          // WHY local date, not .split('T')[0]:
          // release_time is stored as a UTC ISO string. For a user in a non-UTC timezone,
          // .split('T')[0] would give the UTC date — e.g. 8:26 PM Central (UTC-6) stored
          // as "2026-02-27T02:26:40Z" would yield '2026-02-27', placing a file processed
          // on the evening of the 26th into the next day's calendar bucket.
          // Parsing with new Date() and reading getFullYear/Month/Date returns LOCAL parts.
          const d = new Date(item.releaseTime);
          const yy = d.getFullYear();
          const mm = String(d.getMonth() + 1).padStart(2, "0");
          const dd = String(d.getDate()).padStart(2, "0");
          date = `${yy}-${mm}-${dd}`;
        } else {
          // Fallback to today's LOCAL date if no date is available
          const d = new Date();
          date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        }
        
        if (!daysMap.has(date)) {
          daysMap.set(date, []);
        }
        
        // WHY: release_queue uses `pending` for items waiting to be released; the
        // UI language is "scheduled".
        const normalizedStatus: CalendarProgram["status"] =
          item.status === "pending" ? "scheduled" : (item.status as CalendarProgram["status"]);

        const filename = item.filePath.split('/').pop() || item.filePath;
        // WHY split by backslash too: on Windows, file paths use backslashes
        const displayName = filename.includes('\\')
          ? filename.split('\\').pop() || filename
          : filename;

        const program: CalendarProgram = {
          id: item.id,
          profileId: item.profileId,
          profileName: row.profile_name,
          filename: displayName,
          airdate: date,
          status: normalizedStatus,
          releaseTime: item.releaseTime,
          releasedAt: item.releasedAt || undefined,
          errorMessage: item.errorMessage || undefined,
          isPromo: item.isPromo || undefined,
          filePath: item.filePath,
          taggingState: row.tagging_state ?? null,
        };

        daysMap.get(date)!.push(program);

        // ── Weekly show block expansion ──────────────────────────────────────
        // WHY: For "weekly" frequency shows (same file airs on all selected days),
        // the queue entry only has one parsedAirdate. The calendar should show the
        // file on EVERY day in the contiguous block so the user sees Saturday and
        // Sunday are both covered, not just the one date from the filename.
        if (item.parsedAirdate) {
          try {
            if (schedule?.frequency === "weekly" && schedule.daySchedule) {
              const daySchedule = schedule.daySchedule as Record<string, DayScheduleEntry>;
              const [y, mo, d] = date.split("-").map(Number);
              const airdateObj = new Date(y, mo - 1, d);

              const blockStart = findBlockStart(airdateObj, daySchedule);
              const blockEnd   = findBlockEnd(airdateObj, daySchedule);

              // Add the program to each block day OTHER than the original airdate
              const cursor = new Date(blockStart);
              while (cursor <= blockEnd) {
                const cursorDate = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(cursor.getDate()).padStart(2, "0")}`;
                if (cursorDate !== date) {
                  if (!daysMap.has(cursorDate)) {
                    daysMap.set(cursorDate, []);
                  }
                  // Add as a copy with the adjusted airdate
                  daysMap.get(cursorDate)!.push({ ...program, airdate: cursorDate });
                }
                cursor.setDate(cursor.getDate() + 1);
              }
            }
          } catch {
            // WHY: a malformed schedule must never break the calendar.
          }
        }
      }
      
      // Convert to CalendarDay array
      const calendarDays: CalendarDay[] = [];
      for (const [date, programs] of daysMap) {
        // Drop the margin days the query reached into (see
        // WEEKLY_BLOCK_MARGIN_DAYS): callers asked for [startDate, endDate].
        // YYYY-MM-DD strings compare correctly as text.
        const start = startDate?.split("T")[0];
        const end = endDate?.split("T")[0];
        if ((start && date < start) || (end && date > end)) continue;
        calendarDays.push({
          date,
          programs,
        });
      }
      
      return calendarDays.sort((a, b) => a.date.localeCompare(b.date));
      
    } catch (error) {
      logger.error("[CalendarService] Error getting calendar data:", error);
      return [];
    }
  }
  
  /**
   * Get summary statistics for a date range
   */
  async getCalendarSummary(
    profileId?: number,
    startDate?: string,
    endDate?: string
  ): Promise<{
    totalPrograms: number;
    processed: number;
    scheduled: number;
    released: number;
    errors: number;
  }> {
    const data = await this.getCalendarData(profileId, startDate, endDate);
    
    const summary = {
      totalPrograms: 0,
      processed: 0,
      scheduled: 0,
      released: 0,
      errors: 0,
    };
    
    for (const day of data) {
      for (const program of day.programs) {
        summary.totalPrograms++;
        
        switch (program.status) {
          case "processed":
            summary.processed++;
            break;
          case "scheduled":
            summary.scheduled++;
            break;
          case "released":
            summary.released++;
            break;
          case "error":
            summary.errors++;
            break;
        }
      }
    }
    
    return summary;
  }
  
  /**
   * Mark a program as confirmed in the calendar
   */
  async confirmProgram(programId: number): Promise<boolean> {
    const db = getConnection();
    
    try {
      const result = db.prepare(`
        UPDATE release_queue 
        SET status = 'confirmed', 
            released_at = ?
        WHERE id = ?
      `).run(new Date().toISOString(), programId);
      
      return result.changes > 0;
    } catch (error) {
      logger.error("[CalendarService] Error confirming program:", error);
      return false;
    }
  }
  
  /**
   * Get programs for a specific date
   */
  async getProgramsForDate(date: string, profileId?: number): Promise<CalendarProgram[]> {
    const data = await this.getCalendarData(profileId, date, date);
    return data.length > 0 ? data[0].programs : [];
  }
}

export const calendarService = new CalendarService();
