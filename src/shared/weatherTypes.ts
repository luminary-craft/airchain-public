/**
 * Weather Forecast Recorder — shared types.
 *
 * Used by main (nwsClient, scriptComposer, weatherHandlers) and renderer
 * (Weather page). Kept separate from types.ts per musicLibraryTypes.ts
 * precedent: domain-specific types in their own module.
 */
import type { AudioProcessingConfig } from "./types";

/** One NWS forecast period, trimmed to the fields the composer uses. */
export interface NwsPeriod {
  /** NWS period name: "Today", "Tonight", "Thursday", "Thursday Night", … */
  name: string;
  /** ISO datetime with offset, e.g. "2026-07-17T11:00:00-05:00" */
  startTime: string;
  endTime: string;
  isDaytime: boolean;
  /** Whole degrees Fahrenheit. */
  temperature: number;
  /** 0–100, or null when NWS omits it. */
  probabilityOfPrecipitation: number | null;
  /** e.g. "5 to 10 mph" — informational only; composer never reads it. */
  windSpeed: string;
  /** e.g. "20 mph" or null. Composer also falls back to detailedForecast text. */
  windGust: string | null;
  shortForecast: string;
  detailedForecast: string;
}

/**
 * One NWS county zone selected for alert coverage.
 *
 * `zoneId` is the C-type zone (e.g. "MNC013"). WHY county zones and not the
 * public (Z) zones alerts are usually issued against: a station thinks in
 * counties, and NWS resolves C→Z server-side when alerts are queried, so
 * storing counties costs no coverage.
 */
export interface AlertCounty {
  zoneId: string;
  /** NWS's own label for the zone, used verbatim on air. */
  name: string;
  /** Two-letter state/territory code, e.g. "MN", "PR". Drives the area noun. */
  state: string;
}

/** One active NWS alert, trimmed to what the script lead needs. */
export interface WeatherAlert {
  /** NWS event name: "Heat Advisory", "Winter Storm Warning", … */
  event: string;
  /** NWS severity: "Extreme" | "Severe" | "Moderate" | "Minor" | "Unknown". */
  severity: string;
  /** ISO end time (NWS `ends`, falling back to `expires`), or null. */
  ends: string | null;
  /** Names of the SELECTED counties this alert affects, in selection order.
   *  Empty under legacy point-based coverage. */
  counties: string[];
  /** True when the alert covers every selected county — the script then omits
   *  the area clause, since naming them all adds read time and no information.
   *  Always true under legacy point-based coverage. */
  coversAll: boolean;
}

export interface WeatherForecast {
  periods: NwsPeriod[];
  /** ISO timestamp of the successful fetch (for the "forecast as of" label). */
  fetchedAt: string;
}

/** Daypart identifiers. Weekend keys exist only in the Friday pre-record set. */
export type WeatherDaypartKey =
  | "early"       // 00:00–09:59
  | "midday"      // 10:00–16:59
  | "evening"     // 17:00–23:59
  | "sat-early"   // Sat 00:00–16:59
  | "sat-evening" // Sat 17:00–23:59
  | "sun-early";  // Sun 00:00–16:59

export interface WeatherDaypart {
  key: WeatherDaypartKey;
  /** Human label, e.g. "Midday (10 AM–5 PM)". */
  label: string;
  /** YYYY-MM-DD the script covers (Sat/Sun date for weekend keys). */
  date: string;
  /** CART chunk fields derived from the window. */
  cart: {
    startDate: string; // YYYY-MM-DD
    startTime: string; // HH:MM:SS
    endDate: string;   // YYYY-MM-DD
    endTime: string;   // HH:MM:SS (window's true last second, e.g. 16:59:59)
  };
}

/**
 * Per-block time-of-day greetings (v2). Spanning weekend blocks (midnight–5 PM
 * cuts) intentionally have no greeting — one cut airs across two blocks.
 */
export interface WeatherGreetings {
  morning: string;
  afternoon: string;
  evening: string;
}

export interface WeatherSettings {
  /** NWS gridpoint forecast URL. */
  forecastUrl: string;
  /** Lat/lon used by "re-resolve gridpoint" convenience action. */
  latitude: number;
  longitude: number;
  /** Counties whose NWS alerts air in the script. Empty = legacy point-based
   *  behavior, so installs that never open the map read exactly as before. */
  alertCounties: AlertCounty[];
  /** Spoken noun after the area list ("counties", "parishes", "boroughs").
   *  Empty renders a bare list — correct for territories, Hawaii, and
   *  multi-state coverage where no single noun applies. Editable because NWS
   *  county-zone names are not all counties (Louisiana parishes, Alaska
   *  boroughs, Puerto Rico municipios, "Oahu in Honolulu"). */
  areaNoun: string;
  /** Contact email for the NWS-required User-Agent header. */
  contactEmail: string;
  /** Delivery folder (automation import watch folder). */
  destinationPath: string;
  /** Delivered filename template; tokens {YYYYMMDD} {daypart}. */
  filenameTemplate: string;
  /** Broadcast processing preset applied to every take. */
  preset: AudioProcessingConfig;
  metadataDefaults: {
    /** Title template; tokens {MM} {DD} {daypartLabel}. */
    titleTemplate: string;
    artist: string;
    cutId: string;
    category: string;
  };
  /** Time-of-day greetings, one per block (editable). */
  greetings: WeatherGreetings;
  /**
   * Editable intro variants — each script picks ONE by rotation.
   * WHY pools, not toggles (v2): sign-off/intro variety exists to keep the
   * script from sounding canned; variants rotate, they never stack.
   */
  intros: string[];
  /** Editable complete sign-off lines (streaming URL text baked into each
   *  variant); each script picks ONE by rotation, independent of intros. */
  signoffs: string[];
  /** Seasonal clock-change reminder appended to EVERY script while enabled
   *  (spring/fall wording auto-selected by month). */
  dstReminder: boolean;
}

export interface ComposedScript {
  text: string;
  wordCount: number;
  /** Estimated read time at 165 wpm (numbers counted as spoken words). */
  estimatedSeconds: number;
  daypart: WeatherDaypart;
  /** Names of the NWS periods used, for the UI's transparency line. */
  periodNames: string[];
}

/** Row shape for weather_deliveries. */
export interface WeatherDelivery {
  id: number;
  daypartKey: WeatherDaypartKey;
  daypartDate: string;
  scriptText: string;
  deliveredPath: string;
  durationSeconds: number | null;
  deliveredAt: string;
}

export interface WeatherFinalizeRequest {
  takePath: string;
  script: string;
  daypart: WeatherDaypart;
  /** Per-take processing tweaks from the editor's sliders. When present,
   *  finalize renders with THIS chain — the same one the announcer just
   *  previewed — instead of the saved preset (what you hear is what airs). */
  presetOverride?: AudioProcessingConfig;
  metadata: {
    title: string;
    artist: string;
    cutId: string;
    category: string;
    startDate: string;
    startTime: string;
    endDate: string;
    endTime: string;
  };
}

export interface WeatherFinalizeResult {
  deliveredPath: string;
  durationSeconds: number;
  /** False when the file copied fine but the DB log insert failed —
   *  UI must show a "delivered but not logged" warning. */
  loggedOk: boolean;
}

/** A daypart paired with its latest delivery (or null if not yet recorded). */
export interface WeatherDaypartStatus {
  daypart: WeatherDaypart;
  delivery: WeatherDelivery | null;
}

/** One selectable day in the page's day strip (v2 any-day pre-recording). */
export interface WeatherDayOption {
  /** Covered date, YYYY-MM-DD. */
  date: string;
  /** "Today", "Tomorrow", or "Wednesday Jul 22". */
  label: string;
  isToday: boolean;
}

/** Everything the Weather page needs from one weather:getPage round-trip. */
export interface WeatherPageData {
  daypart: WeatherDaypart;
  /** Blocks of the SELECTED day (weekday ×3; Sat ×2; Sun ×2 incl. live evening). */
  dayparts: WeatherDaypart[];
  /** Days selectable in the day strip, bounded by the NWS forecast horizon. */
  days: WeatherDayOption[];
  /** The selected day's date (YYYY-MM-DD). */
  selectedDate: string;
  script: ComposedScript | null;
  statuses: WeatherDaypartStatus[];
  fetchedAt: string | null;
  fetchError: string | null;
  /** Active NWS alerts driving the script lead (most severe first). */
  alerts: WeatherAlert[];
  /** Set when the alerts fetch failed; script still composes from the forecast. */
  alertsError: string | null;
  settings: WeatherSettings;
}
