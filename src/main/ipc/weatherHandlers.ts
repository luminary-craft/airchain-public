/**
 * Weather IPC handlers — script generation, take capture, finalize pipeline.
 *
 * Finalize flow: take → FFmpeg broadcast preset (ProcessingPipeline)
 * → BWF/CART metadata (MetadataService, start/expiry = daypart window) → copy
 * to destination folder → log to weather_deliveries.
 *
 * The profile engine / job queue are deliberately NOT involved: weather is a
 * user-initiated, immediate pipeline.
 */
import { ipcMain, app } from "electron";
import * as fs from "fs";
import * as path from "path";
import { logger } from "../utils/logger";
import { getConnection } from "../database/connection";
import { ProcessingPipeline } from "../engine/processing";
import { MetadataService } from "../engine/metadata";
import {
  fetchForecast, fetchAlerts, getCachedForecast, getCachedAlerts, resolveForecastUrl,
  resolveCountyForPoint, fetchCountyGeometry,
} from "../services/weather/nwsClient";
import { composeScript } from "../services/weather/scriptComposer";
import { variantSeed, signoffSeedFor } from "../../shared/variantSeed";
import { finalizeWeather } from "../services/weather/finalize";
import {
  getDaypartForDate, getCurrentDaypart, daypartsForDate, blocksForDate,
  listUpcomingDays, greetingKeyFor,
} from "../../shared/weatherDayparts";
import { insertDelivery, getLatestDelivery, type NewWeatherDelivery } from "../database/repositories/weatherDeliveryRepo";
// v1's weekendAliasFor mapping is gone: getCurrentDaypart is weekend-native
// (Saturday IS sat-early/sat-evening), so status lookups hit the right key
// directly.
import type {
  WeatherSettings, WeatherDaypartKey, WeatherFinalizeRequest,
} from "../../shared/weatherTypes";
import type { IShowProfile } from "../../shared/types";

// ─── Settings ────────────────────────────────────────────────────────────────

/** Complete defaults — merged under whatever is stored, so new fields appear
 *  automatically for existing installs. */
export const WEATHER_DEFAULTS: WeatherSettings = {
  // Empty until the user picks a location in Weather settings. The coordinates
  // only centre the map (middle of the contiguous United States).
  forecastUrl: "",
  latitude: 39.8283,
  longitude: -98.5795,
  // Empty = legacy point-based alerts. Defaults merge UNDER stored settings,
  // so existing installs adopt both fields without any behavior change.
  alertCounties: [],
  areaNoun: "counties",
  contactEmail: "",
  destinationPath: "",
  filenameTemplate: "WX_{YYYYMMDD}_{daypart}.wav",
  preset: {
    trim: { enabled: false, start: 0, end: 0 },
    // NOTE: AudioProcessor.buildFilterGraph (src/main/engine/audio-chain.ts)
    // maps `eq` to FFmpeg's `equalizer` filter — a single peaking EQ band
    // (frequency/Q/gain), not a high-pass/low-shelf. There is no high-pass
    // option in the current filter graph, so gain stays 0 (no-op boost/cut)
    // and rumble/noise control is left to comp+norm below.
    eq: { enabled: true, settings: { frequency: 80, q: 0.7, gain: 0 } },
    compression: { enabled: true, threshold: -18, ratio: 3, attack: 5, release: 150 },
    normalization: { enabled: true, targetLufs: -16, type: "ebu", truePeak: -1.5, lra: 7 },
    chainOrder: ["trim", "eq", "comp", "norm"],
  },
  metadataDefaults: {
    titleTemplate: "Weather {MM}/{DD} {daypartLabel}",
    artist: "Weather",
    cutId: "WX01",
    category: "WX",
  },
  greetings: {
    morning: "Good morning!",
    afternoon: "Good afternoon!",
    evening: "Good evening!",
  },
  // Generic starting points: add your call letters and frequency. Every line is
  // editable in Weather settings; each script picks ONE by rotation.
  intros: [
    "Here's your forecast.",
    "Today's forecast…",
    "The forecast calls for…",
    "Here's your weather forecast.",
  ],
  signoffs: [
    "That's your forecast.",
    "That's the latest weather forecast.",
    "That's a look at your weather.",
  ],
  dstReminder: false,
};

/** Sent to the NWS when no contact email is set in Weather settings. */
const NO_CONTACT = "no contact set";

const settingsPath = (): string => path.join(app.getPath("userData"), "settings.json");

const loadAllSettings = (): Record<string, unknown> => {
  try {
    if (!fs.existsSync(settingsPath())) return {};
    return JSON.parse(fs.readFileSync(settingsPath(), "utf8"));
  } catch (err) {
    logger.warn("[Weather] Failed to read settings.json:", err);
    return {};
  }
};

export const loadWeatherSettings = (): WeatherSettings => {
  const all = loadAllSettings();
  const stored = (all["weather"] ?? {}) as Partial<WeatherSettings>;
  // Shallow merge + nested merges for objects users may have partially saved.
  // v1 stored shape had { signoff: {…toggles, dstReminder}, streamingUrl }.
  // The one toggle worth migrating is dstReminder (a real user preference);
  // the rest are superseded by the pools.
  const v1Signoff = (stored as { signoff?: { dstReminder?: boolean } }).signoff;
  const merged: WeatherSettings = {
    ...WEATHER_DEFAULTS,
    ...stored,
    preset: { ...WEATHER_DEFAULTS.preset, ...(stored.preset ?? {}) },
    metadataDefaults: { ...WEATHER_DEFAULTS.metadataDefaults, ...(stored.metadataDefaults ?? {}) },
    greetings: { ...WEATHER_DEFAULTS.greetings, ...(stored.greetings ?? {}) },
    // Pools: use stored arrays only when present and non-empty, else defaults.
    intros: Array.isArray(stored.intros) && stored.intros.length > 0 ? stored.intros : WEATHER_DEFAULTS.intros,
    signoffs: Array.isArray(stored.signoffs) && stored.signoffs.length > 0
      ? stored.signoffs
      : WEATHER_DEFAULTS.signoffs,
    dstReminder:
      typeof stored.dstReminder === "boolean"
        ? stored.dstReminder
        : v1Signoff?.dstReminder ?? WEATHER_DEFAULTS.dstReminder,
  };
  // Drop retired v1 keys so they don't round-trip to disk forever.
  const bag = merged as unknown as Record<string, unknown>;
  delete bag["signoff"];
  delete bag["streamingUrl"];
  // Retired with the switch to derived variant selection — the cursors were
  // only ever advanced on delivery, which froze rotation for anyone composing
  // scripts without delivering them. See shared/variantSeed.ts.
  delete bag["introRotationIndex"];
  delete bag["signoffRotationIndex"];
  return merged;
};

const saveWeatherSettings = (settings: WeatherSettings): void => {
  const all = loadAllSettings();
  all["weather"] = settings;
  fs.writeFileSync(settingsPath(), JSON.stringify(all, null, 2));
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

const tempDir = (): string => {
  const dir = path.join(app.getPath("userData"), "weather-temp");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

/**
 * Minimal IShowProfile-shaped object for ProcessingPipeline.
 * WHY this is safe: processFile only reads profile.audio (buildFilterGraph)
 * and profile.export — verified in processing.ts. It does NOT validate other
 * fields. Keep WAV 16/44.1 fixed: broadcast automation target.
 */
const syntheticProfile = (settings: WeatherSettings): IShowProfile =>
  ({
    audio: settings.preset,
    export: { path: settings.destinationPath, format: "wav", wavBitDepth: "16", wavSampleRate: 44100 },
  } as unknown as IShowProfile);

// ─── Registration ────────────────────────────────────────────────────────────

export const registerWeatherHandlers = (): void => {
  const pipeline = new ProcessingPipeline();
  const metadataService = new MetadataService();

  /** weather:getSettings → WeatherSettings (defaults merged) */
  ipcMain.handle("weather:getSettings", async () => {
    try {
      return { success: true, data: loadWeatherSettings() };
    } catch (err) {
      logger.error("[Weather] getSettings failed:", err);
      return { success: false, error: String(err) };
    }
  });

  /** weather:saveSettings(settings) */
  ipcMain.handle("weather:saveSettings", async (_e, settings: WeatherSettings) => {
    try {
      // Nothing engine-owned to preserve any more: variant choice is derived
      // from each script's date and daypart rather than stored cursors, so a
      // settings save can no longer clobber the rotation.
      saveWeatherSettings(settings);
      return { success: true };
    } catch (err) {
      logger.error("[Weather] saveSettings failed:", err);
      return { success: false, error: String(err) };
    }
  });

  /** weather:resolveGridpoint(lat, lon) → new forecast URL (also saved) */
  ipcMain.handle("weather:resolveGridpoint", async (_e, lat: number, lon: number) => {
    try {
      const settings = loadWeatherSettings();
      const url = await resolveForecastUrl(lat, lon, settings.contactEmail || NO_CONTACT);
      saveWeatherSettings({ ...settings, forecastUrl: url, latitude: lat, longitude: lon });
      return { success: true, data: url };
    } catch (err) {
      logger.error("[Weather] resolveGridpoint failed:", err);
      // err.message carries the actionable out-of-coverage text from
      // resolveForecastUrl; String(err) would prefix it with "Error: ".
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /** weather:resolveCounty(lat, lon) → the county zone at that point.
   *  Backs the map's click-to-add-coverage interaction. */
  ipcMain.handle("weather:resolveCounty", async (_e, lat: number, lon: number) => {
    try {
      const settings = loadWeatherSettings();
      const county = await resolveCountyForPoint(lat, lon, settings.contactEmail || NO_CONTACT);
      return { success: true, data: county };
    } catch (err) {
      logger.error("[Weather] resolveCounty failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /** weather:countyGeometry(zoneId) → polygon for map display.
   *  Cached in nwsClient for the process lifetime, so calling this per
   *  selected county on every map open is cheap. */
  ipcMain.handle("weather:countyGeometry", async (_e, zoneId: string) => {
    try {
      const settings = loadWeatherSettings();
      const geometry = await fetchCountyGeometry(zoneId, settings.contactEmail || NO_CONTACT);
      return { success: true, data: geometry };
    } catch (err) {
      logger.error("[Weather] countyGeometry failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /**
   * weather:getPage(daypartKey?, date?) → everything the page needs in one
   * call: selectable days, the selected day's blocks, chosen block, composed
   * script, forecast age, delivery status per block. One round-trip keeps the
   * page snappy.
   *
   * v2 any-day pre-recording: `date` (YYYY-MM-DD) selects which day's blocks
   * to script — today by default. The day strip is clamped to the NWS
   * forecast horizon so we never offer a day we can't script.
   */
  ipcMain.handle("weather:getPage", async (_e, daypartKey?: WeatherDaypartKey, date?: string) => {
    try {
      const settings = loadWeatherSettings();
      const now = new Date();

      // Forecast staleness policy: attempt a fetch when the cache
      // is missing OR older than 30 minutes; on failure fall back to the
      // cached copy with fetchError set so the UI shows the retry banner
      // alongside the stale forecast + its age. WHY a TTL and not
      // cache-forever: an evening announcer must not silently read a
      // morning forecast; WHY not fetch-always: daypart chip switches and
      // post-delivery refreshes shouldn't hammer the NWS API.
      const STALE_MS = 30 * 60 * 1000;
      let forecast = getCachedForecast();
      let fetchError: string | null = null;
      const isStale = !forecast || Date.now() - new Date(forecast.fetchedAt).getTime() > STALE_MS;
      if (isStale) {
        try {
          forecast = await fetchForecast(settings.forecastUrl, settings.contactEmail || NO_CONTACT);
        } catch (err) {
          fetchError = err instanceof Error ? err.message : String(err);
          logger.error("[Weather] forecast fetch failed:", err);
          // forecast keeps the stale cached value (or null on cold start).
        }
      }

      // Active alerts open the script. Refresh alongside
      // a stale forecast so the two stay consistent. WHY non-blocking: unlike
      // a wrong temperature, an unknown alert status is not itself dangerous —
      // a good forecast still airs. A failure surfaces alertsError (UI warning)
      // and falls back to the last known alerts.
      let alerts = getCachedAlerts();
      let alertsError: string | null = null;
      // No location chosen yet: the default coordinates are only a map centre.
      if (isStale && settings.forecastUrl) {
        try {
          alerts = await fetchAlerts(
            settings.latitude, settings.longitude,
            settings.contactEmail || NO_CONTACT,
            settings.alertCounties
          );
        } catch (err) {
          alertsError = err instanceof Error ? err.message : String(err);
          logger.error("[Weather] alerts fetch failed:", err);
        }
      }

      // Day strip: today through the last day the forecast can script.
      // NWS gives ~7 days of periods; derive the horizon from the actual feed
      // so a shortened feed shortens the strip instead of offering blanks.
      // WHY floor of the last period's END: rounding (or using startTime)
      // could offer a strip day the feed only partially covers; floor keeps
      // every offered day fully scriptable. selectPeriods additionally
      // returns [] (→ "no script") if a window somehow overlaps nothing.
      const lastPeriod = forecast?.periods[forecast.periods.length - 1];
      const horizonDays = lastPeriod
        ? Math.max(0, Math.min(9, Math.floor(
            (new Date(lastPeriod.endTime).getTime() - now.getTime()) / 86_400_000
          )))
        : 6;
      const days = listUpcomingDays(now, horizonDays);

      // Selected day: explicit date if it's in the strip, else today.
      const selectedDate = date && days.some((d) => d.date === date) ? date : days[0].date;
      const dayparts = daypartsForDate(selectedDate);

      // Selected block: explicit key if it belongs to the selected day; else
      // the current block for today, or the day's first block for future days.
      const isToday = selectedDate === days[0].date;
      const daypart =
        daypartKey && blocksForDate(selectedDate).includes(daypartKey)
          ? getDaypartForDate(daypartKey, selectedDate)
          : isToday
            ? getCurrentDaypart(now)
            : dayparts[0];

      // v2: greeting per block; spanning weekend blocks get none (they air
      // across two blocks). One intro + one sign-off picked by rotation.
      const gKey = greetingKeyFor(daypart.key);
      // One slot → one seed. Both pools derive from it, so the pairing of
      // intro and sign-off is a property of WHICH script this is, not of how
      // many have been delivered.
      const seed = variantSeed(daypart.date, daypart.key);
      const script = forecast
        ? composeScript({
            periods: forecast.periods,
            daypart,
            greeting: gKey ? settings.greetings[gKey] : "",
            intros: settings.intros,
            signoffs: settings.signoffs,
            // See shared/variantSeed.ts. The old counter advanced only on a
            // completed delivery, so composing without delivering — most of
            // what an operator does — froze the intro and sign-off.
            introIndex: seed,
            signoffIndex: signoffSeedFor(seed, settings.intros.length),
            dstReminder: settings.dstReminder,
            alerts,
            areaNoun: settings.areaNoun,
          })
        : null;

      // NOTE: nothing to advance — the variant is a pure function of the
      // script's date and daypart, so reloading this page yields byte-identical
      // text (the property the old counter existed to protect) while moving to
      // the next daypart or day yields the next variant.

      const db = getConnection();
      const statuses = dayparts.map((d) => ({
        daypart: d,
        delivery: getLatestDelivery(db, d.key, d.date),
      }));

      return {
        success: true,
        data: {
          daypart, dayparts, days, selectedDate, script, statuses,
          fetchedAt: forecast?.fetchedAt ?? null,
          fetchError,
          alerts,
          alertsError,
          settings,
        },
      };
    } catch (err) {
      logger.error("[Weather] getPage failed:", err);
      return { success: false, error: String(err) };
    }
  });

  /** weather:refreshForecast → force re-fetch (Refresh button). */
  ipcMain.handle("weather:refreshForecast", async () => {
    try {
      const settings = loadWeatherSettings();
      const forecast = await fetchForecast(settings.forecastUrl, settings.contactEmail || NO_CONTACT);
      // Refresh alerts alongside — non-blocking so an alerts outage can't fail
      // a good forecast refresh (see weather:getPage rationale).
      try {
        await fetchAlerts(
          settings.latitude, settings.longitude,
          settings.contactEmail || NO_CONTACT,
          settings.alertCounties
        );
      } catch (err) {
        logger.error("[Weather] alerts refresh failed:", err);
      }
      return { success: true, data: { fetchedAt: forecast.fetchedAt } };
    } catch (err) {
      logger.error("[Weather] refreshForecast failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /**
   * weather:previewProcess(wavBase64, preset) → the take rendered through the
   * REAL FFmpeg broadcast chain with the given (possibly tweaked) preset.
   * WHY the real chain and not Web Audio approximations: the preview must be
   * exactly what finalize will deliver — same acompressor/loudnorm code path,
   * same numbers. A ~30 s WAV renders in well under a second.
   */
  ipcMain.handle("weather:previewProcess", async (_e, wavBase64: string, preset: WeatherSettings["preset"]) => {
    const stamp = Date.now();
    const inPath = path.join(tempDir(), `preview_in_${stamp}.wav`);
    const outPath = path.join(tempDir(), `preview_out_${stamp}.wav`);
    try {
      if (!wavBase64) return { success: false, error: "Empty audio" };
      fs.writeFileSync(inPath, Buffer.from(wavBase64, "base64"));
      const settings = loadWeatherSettings();
      const result = await pipeline.processFile(inPath, outPath, syntheticProfile({ ...settings, preset }));
      if (!result.success) return { success: false, error: `Processing failed: ${result.error}` };
      const out = fs.readFileSync(outPath).toString("base64");
      return { success: true, data: { wavBase64: out, durationSeconds: result.durationSeconds } };
    } catch (err) {
      logger.error("[Weather] previewProcess failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      // Previews are throwaway by definition — never keep their temps.
      for (const p of [inPath, outPath]) {
        try { fs.unlinkSync(p); } catch { /* best-effort */ }
      }
    }
  });

  /** weather:saveTake(base64, mimeType) → temp file path for the raw take. */
  ipcMain.handle("weather:saveTake", async (_e, base64: string, mimeType: string) => {
    try {
      if (!base64 || base64.length === 0) return { success: false, error: "Empty recording" };
      const ext = mimeType.includes("webm") ? "webm" : "wav";
      const takePath = path.join(tempDir(), `take_${Date.now()}.${ext}`);
      fs.writeFileSync(takePath, Buffer.from(base64, "base64"));
      logger.info(`[Weather] Take saved: ${takePath} (${Math.round(base64.length / 1024)} KB b64)`);
      return { success: true, data: { takePath } };
    } catch (err) {
      logger.error("[Weather] saveTake failed:", err);
      return { success: false, error: String(err) };
    }
  });

  /**
   * weather:finalize(request) → process, tag, deliver, log.
   * Thin wrapper: all sequencing/error contracts live in the tested
   * finalizeWeather service (Task 6.0); this only wires real dependencies.
   */
  ipcMain.handle("weather:finalize", async (_e, req: WeatherFinalizeRequest) => {
    try {
      const settings = loadWeatherSettings();
      const res = await finalizeWeather(req, {
        // presetOverride = the chain the announcer previewed in the editor;
        // delivering anything else would break what-you-hear-is-what-airs.
        processFile: (input, output) =>
          pipeline.processFile(
            input,
            output,
            syntheticProfile(req.presetOverride ? { ...settings, preset: req.presetOverride } : settings)
          ),
        injectMetadata: (i, o, bext, cart, additional) =>
          metadataService.injectMetadata(i, o, bext, cart, additional),
        fileExists: (p) => fs.existsSync(p),
        copyToDestination: (from, to) => {
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.copyFileSync(from, to);
        },
        insertDelivery: (row) => insertDelivery(getConnection(), row as NewWeatherDelivery),
        removeTemp: (p) => fs.unlinkSync(p),
        tempPathFor: (kind) => path.join(tempDir(), `${kind}_${Date.now()}.wav`),
        joinPath: path.join,
        settings: { destinationPath: settings.destinationPath, filenameTemplate: settings.filenameTemplate },
      });

      // No rotation bookkeeping on delivery any more: the variant is derived
      // from the script's date and daypart (shared/variantSeed.ts), so it is
      // already correct whether or not this recording ever went out. Removing
      // the write also removes a save that raced an open settings modal.
      return res;
    } catch (err) {
      logger.error("[Weather] finalize failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /** weather:getStatus → current daypart + its latest delivery (fast path). */
  ipcMain.handle("weather:getStatus", async () => {
    try {
      // getCurrentDaypart is weekend-native (v2): on a Saturday it returns
      // sat-early/sat-evening, so a Friday pre-record matches directly.
      const daypart = getCurrentDaypart(new Date());
      const delivery = getLatestDelivery(getConnection(), daypart.key, daypart.date);
      return { success: true, data: { daypart, delivery } };
    } catch (err) {
      logger.error("[Weather] getStatus failed:", err);
      return { success: false, error: String(err) };
    }
  });

  // Sweep stale weather temp files (>24 h) once per app start. WHY: failed
  // finalizes intentionally keep their temps for retry; without a sweeper
  // they'd accumulate forever.
  try {
    const dir = tempDir();
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      try {
        if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
      } catch { /* best-effort per file */ }
    }
  } catch (err) {
    logger.warn("[Weather] temp sweep failed:", err);
  }
};
