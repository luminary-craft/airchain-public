/**
 * Schedule Utility Functions
 *
 * Centralized helpers for working with the daySchedule map.
 * WHY: daySchedule uses string keys ("0"-"6") because JSON.stringify
 * coerces numeric keys to strings. These helpers handle the string/number
 * conversion so consumers don't need to worry about it.
 */
import type { DayScheduleEntry } from "./types";

/**
 * Returns the scheduled day-of-week numbers from a daySchedule map.
 * Preserves insertion order (matches Object.keys behavior).
 */
export const getScheduledDays = (
  daySchedule: Record<string, DayScheduleEntry>
): number[] => {
  return Object.keys(daySchedule).map(Number);
};

/**
 * Looks up a day's schedule entry by numeric day-of-week (0=Sun, 6=Sat).
 * Handles the string-key coercion internally.
 */
export const getDayEntry = (
  daySchedule: Record<string, DayScheduleEntry>,
  dayOfWeek: number
): DayScheduleEntry | undefined => {
  return daySchedule[String(dayOfWeek)];
};

/**
 * Returns the earliest airtime across all scheduled days.
 * Useful for deadline calculations when a single representative time is needed.
 */
export const getEarliestAirtime = (
  daySchedule: Record<string, DayScheduleEntry>
): string | undefined => {
  const entries = Object.values(daySchedule);
  if (entries.length === 0) return undefined;
  return entries.reduce((earliest, entry) =>
    entry.airtime < earliest.airtime ? entry : earliest
  ).airtime;
};

/**
 * Finds the first date of the contiguous scheduled block containing `airdate`.
 *
 * WHY: For a "weekly" show (same file airs all selected days), the airdate
 * from the filename might be any day in the block (e.g. Sunday for a Sat+Sun
 * show). The release calculation needs to scan backward from the FIRST day
 * of the block, not from the airdate itself, to find the PREVIOUS block.
 *
 * @param airdate     - A date within the block
 * @param daySchedule - The profile's day schedule map
 * @returns The earliest contiguous scheduled date leading into `airdate`
 */
export const findBlockStart = (
  airdate: Date,
  daySchedule: Record<string, DayScheduleEntry>
): Date => {
  let start = new Date(airdate);
  // Walk backward up to 6 days (a block can't span more than 7 total).
  for (let offset = 1; offset <= 6; offset++) {
    const prev = new Date(airdate);
    prev.setDate(airdate.getDate() - offset);
    if (daySchedule[String(prev.getDay())]) {
      start = prev;
    } else {
      break;
    }
  }
  return start;
};

/**
 * Finds the last date of the contiguous scheduled block containing `airdate`.
 *
 * WHY: Used by the calendar to expand a single queue entry across all days
 * the same file airs (e.g. showing a Sat+Sun file on both calendar days).
 *
 * @param airdate     - A date within the block
 * @param daySchedule - The profile's day schedule map
 * @returns The latest contiguous scheduled date extending from `airdate`
 */
export const findBlockEnd = (
  airdate: Date,
  daySchedule: Record<string, DayScheduleEntry>
): Date => {
  let end = new Date(airdate);
  for (let offset = 1; offset <= 6; offset++) {
    const next = new Date(airdate);
    next.setDate(airdate.getDate() + offset);
    if (daySchedule[String(next.getDay())]) {
      end = next;
    } else {
      break;
    }
  }
  return end;
};

/**
 * Calculates the release date for the "queue" strategy.
 *
 * Algorithm: Scan BACKWARD from the file's airdate (or the start of its
 * airing block for "weekly" frequency) to find the most recent previously-
 * scheduled day. Release at midnight the day after that day.
 *
 * WHY backward: The queue strategy means "release as soon as the previous
 * episode's airtimes are done." For a Sat+Sun weekend show with a file dated
 * April 12 (Sunday), the block start is Saturday April 11. Scanning backward
 * from Saturday finds the previous Sunday April 5 — release is midnight
 * April 6 (already past → releases immediately).
 *
 * For a Mon-Fri daily show (frequency="daily"), each day has its own file,
 * so the scan starts from the airdate directly: Wednesday's file finds
 * Tuesday → release is Wednesday midnight.
 *
 * @param parsedAirdate - The file's air date (Date object, local time)
 * @param daySchedule   - The profile's day schedule map
 * @param frequency     - "weekly" = same file airs all selected days (block-aware);
 *                        "daily" or omitted = per-day file (original behavior)
 * @returns Date set to midnight the day after the previous scheduled day
 */
export const calculateQueueReleaseDate = (
  parsedAirdate: Date,
  daySchedule: Record<string, DayScheduleEntry>,
  frequency?: "daily" | "weekly" | "custom"
): Date => {
  // WHY: For weekly shows, the airdate may be any day in the block (e.g.
  // Sunday for a Sat+Sun show). Scanning backward from Sunday would find
  // Saturday — which is the SAME episode, not the previous one. Using the
  // block's start date ensures we skip past the current airing block.
  const scanFrom = frequency === "weekly"
    ? findBlockStart(parsedAirdate, daySchedule)
    : parsedAirdate;

  // Scan backward from (scanFrom - 1 day) to find the most recent scheduled day.
  // That's the last day of the previous airing block.
  for (let offset = 1; offset <= 7; offset++) {
    const candidate = new Date(scanFrom);
    candidate.setDate(scanFrom.getDate() - offset);
    const dayOfWeek = candidate.getDay();

    if (daySchedule[String(dayOfWeek)]) {
      // Found the previous scheduled day — release at midnight the next day.
      const releaseDate = new Date(candidate);
      releaseDate.setDate(releaseDate.getDate() + 1);
      releaseDate.setHours(0, 0, 0, 0);
      return releaseDate;
    }
  }

  // No previous scheduled day found (first-ever file or unusual schedule).
  // Release immediately — return midnight today.
  const releaseDate = new Date(parsedAirdate);
  releaseDate.setHours(0, 0, 0, 0);
  return releaseDate;
};

/** Largest shift accepted, in days either way. A week or more would be a different episode. */
export const MAX_FILE_DATE_SHIFT_DAYS = 6;

/**
 * Reads a schedule's file-date shift as a safe whole number of days.
 *
 * WHY this exists: some suppliers date a file for a different day than the
 * station airs it (Nightwatch's file is dated Sunday and airs Saturday; Truth
 * for Life Weekend's is dated Saturday and airs Sunday). The calendar places a
 * file by the date in its name, so those shows appeared on the wrong day and
 * read as "missed" on the day they actually aired.
 *
 * The setting comes from saved JSON, so it is validated here rather than
 * trusted: anything that is not a whole number within range counts as 0.
 *
 * @param schedule - A profile's schedule config (or anything shaped like it).
 * @returns Days to ADD to the file's date to get the air day (negative = airs earlier).
 */
export const getFileDateShiftDays = (
  schedule: { fileDateShiftDays?: unknown } | null | undefined
): number => {
  const raw = schedule?.fileDateShiftDays;
  if (typeof raw !== "number" || !Number.isInteger(raw)) return 0;
  if (Math.abs(raw) > MAX_FILE_DATE_SHIFT_DAYS) return 0;
  return raw;
};

/**
 * Moves a YYYY-MM-DD date by a number of days.
 *
 * Works on calendar fields (not milliseconds) so a daylight-saving change
 * cannot land on the wrong day. Returns the input unchanged if it cannot be
 * parsed — a bad date must not take the calendar down.
 *
 * @param isoDate - Date as YYYY-MM-DD (a trailing time part is ignored).
 * @param days - Whole days to add; negative moves earlier.
 */
export const shiftIsoDate = (isoDate: string, days: number): string => {
  if (!days) return isoDate.split("T")[0];
  const [y, m, d] = isoDate.split("T")[0].split("-").map(Number);
  if (![y, m, d].every(Number.isFinite)) return isoDate;
  const moved = new Date(y, m - 1, d + days);
  return `${moved.getFullYear()}-${String(moved.getMonth() + 1).padStart(2, "0")}-${String(moved.getDate()).padStart(2, "0")}`;
};
