/**
 * Pure selection helpers for the location picker.
 *
 * WHY a separate module: Leaflet needs a real DOM and is not worth mounting in
 * unit tests, but the selection RULES are worth testing. Keeping them pure and
 * out of the component makes that possible.
 */
import type { AlertCounty } from "../../../shared/weatherTypes";

/**
 * Add the county if absent, remove it if present.
 *
 * Identity is `zoneId` — NWS display names vary ("Blue Earth" vs "Blue Earth
 * County") and must never drive equality. Returns a new array; never mutates.
 */
export const toggleCounty = (selected: AlertCounty[], county: AlertCounty): AlertCounty[] =>
  selected.some((c) => c.zoneId === county.zoneId)
    ? selected.filter((c) => c.zoneId !== county.zoneId)
    : [...selected, county];

/** Unique state codes across the selection, in first-seen order. Drives the
 *  area-noun default, which is why blanks are dropped rather than counted. */
export const statesOf = (selected: AlertCounty[]): string[] =>
  Array.from(new Set(selected.map((c) => c.state).filter(Boolean)));
