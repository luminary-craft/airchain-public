/**
 * NWS (api.weather.gov) client for the weather recorder.
 *
 * - NWS requires a User-Agent identifying the app and a contact address;
 *   requests without one may be rejected. https://www.weather.gov/documentation/services-web-api
 * - The last successful forecast is cached in module memory so the renderer
 *   can show "forecast as of HH:MM" and stale data when a refresh fails.
 */
import { logger } from "../../utils/logger";
import type {
  NwsPeriod, WeatherForecast, WeatherAlert, AlertCounty,
} from "../../../shared/weatherTypes";

let cache: WeatherForecast | null = null;
let alertsCache: WeatherAlert[] = [];
/** zoneId → GeoJSON geometry. Static data; cached for the process lifetime. */
const geometryCache = new Map<string, { type: string; coordinates: unknown }>();

export const getCachedForecast = (): WeatherForecast | null => cache;
export const getCachedAlerts = (): WeatherAlert[] => alertsCache;

/** Test hook — module-level cache must not leak between tests. */
export const __resetCacheForTests = (): void => {
  cache = null;
  alertsCache = [];
  geometryCache.clear();
};

/** NWS requires an app name + contact address on every request. */
const nwsHeaders = (contactEmail: string) => ({
  "User-Agent": `airchain-weather (${contactEmail})`,
  Accept: "application/geo+json",
});

/** Coerce one raw NWS period into our trimmed shape; throws on missing basics. */
const parsePeriod = (raw: unknown): NwsPeriod => {
  const p = raw as Record<string, unknown>;
  if (typeof p?.name !== "string" || typeof p?.temperature !== "number") {
    throw new Error("NWS period missing name/temperature");
  }
  const pop = p.probabilityOfPrecipitation as { value?: number | null } | undefined;
  return {
    name: p.name,
    startTime: String(p.startTime ?? ""),
    endTime: String(p.endTime ?? ""),
    isDaytime: Boolean(p.isDaytime),
    temperature: p.temperature,
    probabilityOfPrecipitation:
      typeof pop?.value === "number" ? pop.value : null,
    windSpeed: String(p.windSpeed ?? ""),
    windGust: typeof p.windGust === "string" ? p.windGust : null,
    shortForecast: String(p.shortForecast ?? ""),
    detailedForecast: String(p.detailedForecast ?? ""),
  };
};

/**
 * Fetch and parse the gridpoint forecast. Throws on network/HTTP/parse
 * failure — callers surface the message; the previous cache is preserved.
 */
export const fetchForecast = async (
  forecastUrl: string,
  contactEmail: string
): Promise<WeatherForecast> => {
  if (!forecastUrl) {
    throw new Error("No weather location is set. Choose one in Weather settings.");
  }
  const res = await fetch(forecastUrl, { headers: nwsHeaders(contactEmail) });
  if (!res.ok) {
    throw new Error(`NWS forecast request failed: HTTP ${res.status}`);
  }
  const body = (await res.json()) as { properties?: { periods?: unknown[] } };
  const rawPeriods = body?.properties?.periods;
  if (!Array.isArray(rawPeriods) || rawPeriods.length === 0) {
    throw new Error("NWS response had no forecast periods");
  }
  const forecast: WeatherForecast = {
    periods: rawPeriods.map(parsePeriod),
    fetchedAt: new Date().toISOString(),
  };
  cache = forecast;
  logger.info(`[Weather] Forecast fetched: ${forecast.periods.length} periods`);
  return forecast;
};

// Most-severe-first ordering for the script lead (the composer caps at two).
const SEVERITY_RANK: Record<string, number> = {
  Extreme: 0, Severe: 1, Moderate: 2, Minor: 3, Unknown: 4,
};

/** One raw alert feature → WeatherAlert, or null when malformed. */
const parseAlert = (raw: { properties?: Record<string, unknown> }): WeatherAlert | null => {
  const p = raw?.properties;
  if (!p || typeof p.event !== "string") return null; // skip malformed entries
  return {
    event: p.event,
    severity: typeof p.severity === "string" ? p.severity : "Unknown",
    // NWS `ends` is often null while `expires` is set; either works on air.
    ends:
      typeof p.ends === "string" ? p.ends
      : typeof p.expires === "string" ? p.expires
      : null,
    // Defaults are the point-based shape: no county list, and one point is
    // trivially "all" of the covered area, so the script omits the area clause.
    counties: [],
    coversAll: true,
  };
};

/** Alert identity for cross-county dedup. NWS `id` is unique per issuance;
 *  event+end time is a safe fallback when a feed omits it. */
const alertKey = (p: Record<string, unknown>): string =>
  typeof p.id === "string" ? p.id : `${String(p.event)}|${String(p.ends ?? p.expires ?? "")}`;

const sortBySeverity = (alerts: WeatherAlert[]): WeatherAlert[] =>
  alerts.sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9));

/** GET /alerts/active?<query> → raw features. Throws on HTTP failure. */
const fetchAlertFeatures = async (
  query: string,
  contactEmail: string
): Promise<Array<{ properties?: Record<string, unknown> }>> => {
  const res = await fetch(`https://api.weather.gov/alerts/active?${query}`, {
    headers: nwsHeaders(contactEmail),
  });
  if (!res.ok) throw new Error(`NWS alerts request failed: HTTP ${res.status}`);
  const body = (await res.json()) as { features?: Array<{ properties?: Record<string, unknown> }> };
  return Array.isArray(body?.features) ? body.features : [];
};

/**
 * Fetch active alerts for the station's coverage,
 * extended for multi-county coverage.
 *
 * With NO counties selected this is the original point query, unchanged — the
 * legacy path every existing install takes until someone opens the map.
 *
 * With counties selected it issues ONE QUERY PER COUNTY. WHY not a single
 * `?zone=A,B,C` request: alerts are issued against public (Z) zones while we
 * store county (C) zones, so the response's `affectedZones` cannot be
 * intersected with our selection to learn WHICH counties are affected.
 * Querying per county yields that mapping directly, which the script needs in
 * order to name them. A handful of small requests per refresh is an acceptable
 * price, and the caller already caches on a staleness window.
 *
 * A single county's failure is logged and skipped rather than thrown: a
 * partial alert picture beats none, and the forecast must still air.
 */
export const fetchAlerts = async (
  latitude: number,
  longitude: number,
  contactEmail: string,
  counties: AlertCounty[] = []
): Promise<WeatherAlert[]> => {
  if (counties.length === 0) {
    const features = await fetchAlertFeatures(`point=${latitude},${longitude}`, contactEmail);
    const alerts = sortBySeverity(
      features.map(parseAlert).filter((a): a is WeatherAlert => a !== null)
    );
    alertsCache = alerts;
    logger.info(`[Weather] Active alerts (point): ${alerts.length}`);
    return alerts;
  }

  const results = await Promise.all(
    counties.map(async (county) => {
      try {
        return { county, features: await fetchAlertFeatures(`zone=${county.zoneId}`, contactEmail) };
      } catch (err) {
        logger.error(`[Weather] Alerts failed for ${county.zoneId}:`, err);
        return { county, features: [] };
      }
    })
  );

  // Merge: one entry per distinct alert, carrying the counties it appeared in.
  const merged = new Map<string, { alert: WeatherAlert; counties: string[] }>();
  for (const { county, features } of results) {
    for (const f of features) {
      const parsed = parseAlert(f);
      if (!parsed) continue;
      const key = alertKey(f.properties as Record<string, unknown>);
      const existing = merged.get(key);
      if (existing) {
        if (!existing.counties.includes(county.name)) existing.counties.push(county.name);
      } else {
        merged.set(key, { alert: parsed, counties: [county.name] });
      }
    }
  }

  const alerts = sortBySeverity(
    Array.from(merged.values()).map(({ alert, counties: hit }) => ({
      ...alert,
      counties: hit,
      coversAll: hit.length === counties.length,
    }))
  );
  alertsCache = alerts;
  logger.info(`[Weather] Active alerts across ${counties.length} counties: ${alerts.length}`);
  return alerts;
};

/**
 * Resolve the NWS county zone containing a point.
 * https://api.weather.gov/zones?point={lat},{lon}&type=county
 *
 * WHY county (C) zones and not public (Z) zones: a station thinks in counties,
 * and NWS resolves C→Z server-side when alerts are queried — verified that
 * `alerts/active?zone=CAC047` returns an alert issued against CAZ301. Storing
 * counties therefore costs no coverage.
 */
export const resolveCountyForPoint = async (
  latitude: number,
  longitude: number,
  contactEmail: string
): Promise<AlertCounty> => {
  const res = await fetch(
    `https://api.weather.gov/zones?point=${latitude},${longitude}&type=county`,
    { headers: nwsHeaders(contactEmail) }
  );
  if (!res.ok) throw new Error(`NWS zone lookup failed: HTTP ${res.status}`);
  const body = (await res.json()) as { features?: Array<{ properties?: Record<string, unknown> }> };
  const p = body?.features?.[0]?.properties;
  if (!p || typeof p.id !== "string") {
    throw new Error("NWS returned no county zone for that location.");
  }
  return {
    zoneId: p.id,
    name: typeof p.name === "string" ? p.name : p.id,
    state: typeof p.state === "string" ? p.state : "",
  };
};

/**
 * Fetch a county zone's polygon for map display (~23 KB each).
 * https://api.weather.gov/zones/county/{zoneId}
 */
export const fetchCountyGeometry = async (
  zoneId: string,
  contactEmail: string
): Promise<{ type: string; coordinates: unknown }> => {
  const cached = geometryCache.get(zoneId);
  if (cached) return cached;

  const res = await fetch(`https://api.weather.gov/zones/county/${zoneId}`, {
    headers: nwsHeaders(contactEmail),
  });
  if (!res.ok) throw new Error(`NWS zone geometry failed: HTTP ${res.status}`);
  const body = (await res.json()) as { geometry?: { type?: string; coordinates?: unknown } };
  if (!body?.geometry?.type) throw new Error(`NWS zone ${zoneId} has no geometry.`);
  const geometry = body.geometry as { type: string; coordinates: unknown };
  geometryCache.set(zoneId, geometry);
  return geometry;
};

/**
 * Resolve a gridpoint forecast URL from lat/lon.
 * https://api.weather.gov/points/{lat},{lon} → properties.forecast
 *
 * WHY the bespoke messages: coordinates are a first-class input mode in the
 * location picker, so these errors are read by a user who typed a location —
 * not only by a developer reading logs. Three real outcomes, each verified
 * against the live API:
 *   404              → outside NWS entirely (London, Ottawa, Mexico City)
 *   200 + no forecast → inside NWS but no gridpoint product (American Samoa)
 *   200 + forecast    → success
 */
export const resolveForecastUrl = async (
  latitude: number,
  longitude: number,
  contactEmail: string
): Promise<string> => {
  const res = await fetch(`https://api.weather.gov/points/${latitude},${longitude}`, {
    headers: nwsHeaders(contactEmail),
  });
  if (res.status === 404) {
    throw new Error(
      "That location is outside NWS coverage, which serves the United States and its territories only."
    );
  }
  if (!res.ok) throw new Error(`NWS points lookup failed: HTTP ${res.status}`);
  const body = (await res.json()) as { properties?: { forecast?: string } };
  const url = body?.properties?.forecast;
  if (!url) {
    throw new Error(
      "NWS has no forecast grid for that location. Alerts may still work there, but the forecast script cannot be built."
    );
  }
  return url;
};
