/**
 * Weather daypart math — pure, shared between main and renderer.
 *
 * Blocks (station local time):
 *   early    00:00:00–09:59:59  "Morning"
 *   midday   10:00:00–16:59:59  "Afternoon"
 *   evening  17:00:00–23:59:59  "Evening"
 * Weekend structure (fewer recordings on weekends):
 *   sat-early    Sat 00:00–16:59:59   (one cut spans morning + afternoon)
 *   sat-evening  Sat 17:00–23:59:59
 *   sun-early    Sun 00:00–16:59:59
 *   (Sunday evening uses the weekday "evening" key — the Sunday-night
 *    announcer records it live for Sunday night / Monday morning.)
 *
 * v2: any date within the forecast horizon can be scripted/pre-recorded, so
 * every builder here is date-first — a block is (key + covered date), and the
 * covered date's weekday decides which block keys exist for it.
 *
 * WHY local time (no UTC conversion): the station, its announcers, and the
 * automation system share one wall clock; converting through UTC would only
 * introduce DST edge cases in exactly the fields (CART start/end) automation
 * compares against local time.
 */
import type { WeatherDaypart, WeatherDaypartKey, WeatherDayOption } from "./weatherTypes";

interface WindowDef {
  start: string; // "HH:MM:SS"
  end: string;   // "HH:MM:SS" — true last second of the window
  label: string;
}

const pad = (n: number): string => String(n).padStart(2, "0");

const localIsoDate = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const addDays = (d: Date, days: number): Date => {
  const copy = new Date(d);
  copy.setDate(copy.getDate() + days);
  return copy;
};

/** Noon anchor avoids DST edges when deriving a covered date's weekday. */
const dowOf = (isoDate: string): number => new Date(`${isoDate}T12:00:00`).getDay();

// Labels are the plain time-of-day terms — the day is shown separately in the
// page's day strip, so no date range or day-name prefix is needed. Weekend
// morning cuts span midnight–5 PM (morning + afternoon in one recording).
const WINDOWS: Record<WeatherDaypartKey, WindowDef> = {
  early:         { start: "00:00:00", end: "09:59:59", label: "Morning" },
  midday:        { start: "10:00:00", end: "16:59:59", label: "Afternoon" },
  evening:       { start: "17:00:00", end: "23:59:59", label: "Evening" },
  "sat-early":   { start: "00:00:00", end: "16:59:59", label: "Morning & Afternoon" },
  "sat-evening": { start: "17:00:00", end: "23:59:59", label: "Evening" },
  "sun-early":   { start: "00:00:00", end: "16:59:59", label: "Morning & Afternoon" },
};

/** Build the block descriptor for an explicit covered date (v2 primitive). */
export const getDaypartForDate = (key: WeatherDaypartKey, isoDate: string): WeatherDaypart => {
  const def = WINDOWS[key];
  return {
    key,
    label: def.label,
    date: isoDate,
    cart: { startDate: isoDate, startTime: def.start, endDate: isoDate, endTime: def.end },
  };
};

/** Days until next Saturday/Sunday. On Friday: Sat = +1, Sun = +2. */
const daysUntil = (now: Date, targetDow: number): number =>
  ((targetDow - now.getDay()) + 7) % 7 || 7;

/**
 * Build the daypart for a key relative to `now` (weekday keys → today;
 * weekend keys → the next matching Sat/Sun). Kept for callers that think in
 * keys rather than dates (finalize tests, To-Do card).
 */
export const getDaypartForKey = (key: WeatherDaypartKey, now: Date): WeatherDaypart => {
  const offset =
    key === "sat-early" || key === "sat-evening" ? daysUntil(now, 6)
    : key === "sun-early" ? daysUntil(now, 0)
    : 0;
  return getDaypartForDate(key, localIsoDate(addDays(now, offset)));
};

/**
 * Block keys that exist for a covered date, in air order.
 * Saturday: 2 recordings; Sunday: pre-recordable sun-early + live evening;
 * weekdays: the standard trio.
 */
export const blocksForDate = (isoDate: string): WeatherDaypartKey[] => {
  const dow = dowOf(isoDate);
  if (dow === 6) return ["sat-early", "sat-evening"];
  if (dow === 0) return ["sun-early", "evening"];
  return ["early", "midday", "evening"];
};

/** All block descriptors for a covered date. */
export const daypartsForDate = (isoDate: string): WeatherDaypart[] =>
  blocksForDate(isoDate).map((k) => getDaypartForDate(k, isoDate));

/**
 * The block whose window contains `now`, using the DAY's own key set —
 * weekend-native (v2): on Saturday morning this is sat-early, not "early",
 * so a Friday pre-record satisfies the status check directly.
 */
export const getCurrentDaypart = (now: Date): WeatherDaypart => {
  const date = localIsoDate(now);
  const h = now.getHours();
  const dow = now.getDay();
  let key: WeatherDaypartKey;
  if (dow === 6) key = h < 17 ? "sat-early" : "sat-evening";
  else if (dow === 0) key = h < 17 ? "sun-early" : "evening";
  else key = h < 10 ? "early" : h < 17 ? "midday" : "evening";
  return getDaypartForDate(key, date);
};

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Selectable days for the page's day strip: today through `horizonDays` ahead
 * (callers clamp to the NWS forecast horizon so we never offer a day we can't
 * script).
 */
export const listUpcomingDays = (now: Date, horizonDays = 6): WeatherDayOption[] => {
  const days: WeatherDayOption[] = [];
  for (let i = 0; i <= horizonDays; i++) {
    const d = addDays(now, i);
    const label =
      i === 0 ? "Today"
      : i === 1 ? "Tomorrow"
      : `${DAY_NAMES[d.getDay()]} ${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`;
    days.push({ date: localIsoDate(d), label, isToday: i === 0 });
  }
  return days;
};

/**
 * Which greeting a block should open with, or null for spanning weekend
 * blocks (a midnight–5 PM cut airs across morning AND afternoon, so a
 * time-of-day greeting would be wrong for part of its life).
 */
export const greetingKeyFor = (
  key: WeatherDaypartKey
): "morning" | "afternoon" | "evening" | null => {
  if (key === "early") return "morning";
  if (key === "midday") return "afternoon";
  if (key === "evening" || key === "sat-evening") return "evening";
  return null; // sat-early / sun-early span two blocks
};
