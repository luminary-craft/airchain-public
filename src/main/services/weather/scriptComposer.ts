/**
 * Broadcast script composer — pure functions, no I/O.
 *
 * Encodes a set of on-air weather writing rules:
 *   1. Cloud condition first.
 *   2. Precip in words, never percentages (ladder below).
 *   3. Temps to nearest 5°, exact within 28–36 °F (road conditions).
 *   4. Wind only when gusty (≥25 mph), gust speed only.
 *   5. Rain/snow amounts last, simplified to a spoken upper bound.
 * Target: ≤30 seconds read at ~165 wpm.
 */
import type { NwsPeriod, WeatherAlert, WeatherDaypart, ComposedScript } from "../../../shared/weatherTypes";
import { formatAreaList } from "../../../shared/weatherAreaNames";

// ─── Rule helpers (exported for direct unit testing) ─────────────────────────

const CLOUD_KEYWORDS: Array<[RegExp, string]> = [
  [/mostly sunny/i, "Mostly sunny"],
  [/partly sunny/i, "Partly sunny"],
  [/mostly cloudy/i, "Mostly cloudy"],
  [/partly cloudy/i, "Partly cloudy"],
  [/mostly clear/i, "Mostly clear"],
  [/patchy fog/i, "Patchy fog"],
  [/areas of fog/i, "Areas of fog"],
  [/sunny/i, "Sunny"],
  [/cloudy/i, "Cloudy"],
  [/clear/i, "Clear"],
];

/**
 * Sky-cover phrase, or null when the forecast has none (e.g. bare "Snow").
 *
 * WHY earliest-match, not keyword-priority: NWS chains conditions with "then"
 * ("Partly Cloudy then Mostly Sunny") and the announcer leads with the CURRENT
 * sky cover — the first condition in the text. Ties at the same position take
 * the longer match so "Mostly Sunny" beats bare "Sunny".
 */
export const cloudCondition = (p: NwsPeriod): string | null => {
  for (const source of [p.shortForecast, p.detailedForecast]) {
    let best: { index: number; length: number; phrase: string } | null = null;
    for (const [re, phrase] of CLOUD_KEYWORDS) {
      const m = source.match(re);
      if (!m || m.index === undefined) continue;
      const better =
        !best ||
        m.index < best.index ||
        (m.index === best.index && m[0].length > best.length);
      if (better) best = { index: m.index, length: m[0].length, phrase };
    }
    if (best) return best.phrase;
  }
  return null;
};

/** Precip event type pulled from forecast text, most specific first. */
const precipEvent = (text: string): string => {
  const t = text.toLowerCase();
  const hasShowers = /shower/.test(t);
  const hasStorms = /thunderstorm/.test(t);
  const hasSnow = /snow/.test(t);
  // WHY \brain\b: bare /rain/ would also match "rainfall" in amount sentences.
  const hasRain = /\brain\b/.test(t);
  if (hasShowers && hasStorms) return "showers and thunderstorms";
  if (hasStorms) return "thunderstorms";
  // Mixed shoulder-season events: dropping "snow" would mislead drivers.
  if (hasShowers && hasSnow && hasRain) return "rain and snow showers";
  if (hasShowers && hasSnow) return "snow showers";
  if (hasShowers) return "showers";
  if (hasSnow) return "snow";
  if (/drizzle/.test(t)) return "drizzle";
  if (hasRain) return "rain";
  return "precipitation";
};

/**
 * The precipitation word ladder. Guidelines give 10–30 / 40–60 / 70–80 / 90–100;
 * gaps resolve to the nearest band: <10 omit, <35 slight chance,
 * <65 chance, <85 good chance, else the event itself.
 */
export const precipPhrase = (pop: number | null, forecastText: string): string | null => {
  if (pop === null || pop < 10) return null;
  const event = precipEvent(forecastText);
  if (pop < 35) return `A slight chance of ${event}`;
  if (pop < 65) return `A chance of ${event}`;
  if (pop < 85) return `A good chance of ${event}`;
  // 85+: state the event, capitalized as a sentence opener.
  return event.charAt(0).toUpperCase() + event.slice(1);
};

/**
 * NWS timing clause for precipitation ("mainly after 2pm", "before noon",
 * "after midnight") — timing is the actionable part of a rain forecast
 *. Clock times are normalized to spoken "2 PM" form.
 * Returns null when the forecast text carries no timing.
 */
export const precipTiming = (detailedForecast: string): string | null => {
  const m = detailedForecast.match(
    /\b(?:mainly\s+)?(?:after|before)\s+(?:midnight|noon|\d{1,2}\s*(?:am|pm))\b/i
  );
  if (!m) return null;
  return m[0]
    .toLowerCase()
    .replace(/(\d{1,2})\s*(am|pm)/i, (_, h: string, ap: string) => `${h} ${ap.toUpperCase()}`);
};

/** Nearest 5°, except exact within the 28–36 °F road-condition band. */
export const roundTemperature = (t: number): number =>
  t >= 28 && t <= 36 ? t : Math.round(t / 5) * 5;

/** Spoken temperature — an announcer cannot read "-10"; below zero is "10 below". */
export const spokenTemp = (t: number): string => (t < 0 ? `${Math.abs(t)} below` : String(t));

/**
 * Day-3+ range wording ("highs in the mid 90s") — confidence drops with
 * distance, and a range admits that honestly. Null below
 * 10°: "in the low 0s" reads as gibberish, callers fall back to numerals.
 */
export const tempRangePhrase = (t: number, isDay: boolean): string | null => {
  if (t < 10) return null;
  const ones = t % 10;
  const band = ones <= 3 ? "low" : ones <= 6 ? "mid" : "upper";
  const decade = Math.floor(t / 10) * 10;
  return `${isDay ? "highs" : "lows"} in the ${band} ${decade}s`;
};

/**
 * Seasonal apparent-temperature phrase:
 *   Nov–Mar → wind chill, only when it runs 10°+ below the actual temp.
 *   Jun–Aug → heat index, DAYTIME only, at 95°+.
 * Silent otherwise — a comfort field spoken every day becomes wallpaper;
 * the thresholds keep it for days that change listener behavior. Values
 * come from NWS detailedForecast prose and round per the station 5° rule.
 */
export const comfortPhrase = (p: NwsPeriod, month: number): string | null => {
  if (month >= 11 || month <= 3) {
    const m = p.detailedForecast.match(/wind chill values as low as (-?\d+)/i);
    if (!m) return null;
    const chill = parseInt(m[1], 10);
    if (p.temperature - chill < 10) return null;
    return `a wind chill near ${spokenTemp(roundTemperature(chill))}`;
  }
  if (month >= 6 && month <= 8) {
    // Heat index belongs on the daytime high — NWS carries the value into the
    // overnight period too, but "a low near 75, feeling closer to 100" is
    // self-contradictory on air (user 2026-07-24).
    if (!p.isDaytime) return null;
    const m = p.detailedForecast.match(/heat index values as high as (\d+)/i);
    if (!m) return null;
    const heatIndex = parseInt(m[1], 10);
    if (heatIndex < 95) return null;
    return `feeling closer to ${roundTemperature(heatIndex)}`;
  }
  return null;
};

const GUST_MIN_MPH = 25;

/** Gust mention (≥25 mph) or null. Steady wind is never mentioned. */
export const gustPhrase = (p: NwsPeriod): string | null => {
  let gust: number | null = null;
  if (p.windGust) {
    const m = p.windGust.match(/(\d+)\s*mph/i);
    if (m) gust = parseInt(m[1], 10);
  }
  if (gust === null) {
    // NWS sometimes carries gusts only in prose: "with gusts as high as 35 mph".
    const m = p.detailedForecast.match(/gusts as high as (\d+)\s*mph/i);
    if (m) gust = parseInt(m[1], 10);
  }
  if (gust === null || gust < GUST_MIN_MPH) return null;
  return `Breezy, with winds gusting to ${gust} miles per hour`;
};

/**
 * Fraction → spoken words for smooth on-air delivery. Covers the fraction
 * vocabulary NWS actually uses in amount sentences; unknown values fall back
 * to "<value> inches" (numeric upper bounds).
 */
const spokenFraction = (s: string): string => {
  const map: Record<string, string> = {
    "a tenth": "a tenth of an inch", "tenth": "a tenth of an inch", "one tenth": "a tenth of an inch",
    "a quarter": "a quarter of an inch", "quarter": "a quarter of an inch", "one quarter": "a quarter of an inch",
    "a third": "a third of an inch", "third": "a third of an inch", "one third": "a third of an inch",
    "half": "half an inch", "a half": "half an inch", "one half": "half an inch", "half an": "half an inch",
    "three quarters": "three quarters of an inch",
    "one": "an inch", "an": "an inch", "an inch": "an inch",
  };
  return map[s.trim().toLowerCase()] ?? `${s.trim()} inches`;
};

/**
 * Simplify NWS amount sentences to the spoken upper bound:
 *   "New rainfall amounts between a tenth and quarter of an inch possible."
 *     → "New rainfall up to a quarter of an inch possible"
 *   "New rainfall amounts of less than a tenth of an inch possible."
 *     → "New rainfall up to a tenth of an inch possible"
 *   "New snow accumulation of 1 to 3 inches possible."
 *     → "New snow up to 3 inches possible"
 *
 * WHY separate range/single-bound patterns: a single lazy regex let the
 * capture swallow "of less than a tenth" whole, producing on-air gibberish.
 * The range form requires a literal "between … and"; the single-bound form
 * strips its own "less than" before capturing.
 */
export const amountPhrase = (p: NwsPeriod): string | null => {
  const text = p.detailedForecast;
  // Range form — keep only the upper bound ("between a tenth and quarter").
  let m = text.match(/new rainfall amounts between\s+.+?\s+and\s+(.+?)\s+of an inch possible/i);
  if (m) return `New rainfall up to ${spokenFraction(m[1])} possible`;
  // Single-bound form, incl. "of less than a tenth of an inch".
  m = text.match(/new rainfall amounts of (?:less than\s+)?(.+?)\s+(?:of an\s+)?inch(?:es)? possible/i);
  if (m) return `New rainfall up to ${spokenFraction(m[1])} possible`;
  // Snow with a numeric upper bound ("of 1 to 3 inches").
  m = text.match(/new snow accumulation of (?:.+?\s+to\s+)?(\d+(?:\.\d+)?)\s+inch(?:es)? possible/i);
  if (m) return `New snow up to ${m[1]} inches possible`;
  // Snow worded without digits ("of less than one inch" / "less than an inch").
  m = text.match(/new snow accumulation of less than\s+(.+?)\s+inch(?:es)? possible/i);
  if (m) return `New snow up to ${spokenFraction(m[1])} possible`;
  return null;
};

/** ~165 wpm; numeric tokens count double ("97" reads "ninety-seven"). */
export const estimateReadSeconds = (text: string): number => {
  const tokens = text.split(/\s+/).filter(Boolean);
  let words = 0;
  for (const tok of tokens) words += /\d/.test(tok) ? 2 : 1;
  return (words / 165) * 60;
};

// ─── Period selection ────────────────────────────────────────────────────────

/**
 * 5 consecutive periods starting at the first that overlaps the daypart
 * window (spec: weekend scripts and non-current dayparts both use overlap,
 * never "now"). Returns fewer than 5 when the feed is short.
 */
export const selectPeriods = (periods: NwsPeriod[], daypart: WeatherDaypart): NwsPeriod[] => {
  // Evening blocks (5 PM–midnight) anchor at the covered date's NIGHT period.
  // WHY: NWS "Today" runs 06:00–18:00 and overlaps the window's first hour,
  // so a pure overlap test would open the evening forecast with the dying
  // hour of daytime instead of "Tonight" (guidelines: evening forecasts run
  // "tonight through the night after tomorrow night").
  if (daypart.key === "evening" || daypart.key === "sat-evening") {
    const nightIdx = periods.findIndex((p) => {
      if (p.isDaytime) return false;
      const s = new Date(p.startTime);
      const pad = (n: number) => String(n).padStart(2, "0");
      const startDay = `${s.getFullYear()}-${pad(s.getMonth() + 1)}-${pad(s.getDate())}`;
      return startDay === daypart.date;
    });
    if (nightIdx !== -1) return periods.slice(nightIdx, nightIdx + 5);
    // No night period for the date (edge: truncated feed) → fall through to
    // the overlap anchor rather than returning nothing usable.
  }

  const windowStart = new Date(`${daypart.cart.startDate}T${daypart.cart.startTime}`);
  const windowEnd = new Date(`${daypart.cart.endDate}T${daypart.cart.endTime}`);
  const startIdx = periods.findIndex((p) => {
    const ps = new Date(p.startTime);
    const pe = new Date(p.endTime);
    return ps < windowEnd && pe > windowStart; // overlap test
  });
  // No overlap → no script. WHY not a best-effort slice (v1 behavior): for a
  // daypart beyond the feed's reach that would silently compose TODAY's
  // weather under the future day's CART window and filename — deliverable and
  // wrong on air. Empty triggers composeScript's no-script guard instead.
  if (startIdx === -1) return [];

  // Morning cuts must not open with the overnight low (user 2026-07-24): by
  // air time it has essentially already happened and can't inform the day.
  // Skip the leading overnight period ("Early this morning") so the script
  // opens with Today — the first low the listener hears is the UPCOMING
  // (Tonight) low, not the one that's passing. Only the early-type blocks
  // hit this; midday/evening already anchor past the overnight period.
  const isMorningBlock =
    daypart.key === "early" || daypart.key === "sat-early" || daypart.key === "sun-early";
  let start = startIdx;
  if (isMorningBlock) {
    const first = periods[start];
    if (first && !first.isDaytime && localDayOf(first.endTime) === daypart.date) {
      start += 1;
    }
  }
  return periods.slice(start, start + 5);
};

// ─── Script assembly ─────────────────────────────────────────────────────────

/** Fallbacks when the user empties a pool in settings — a script must always
 *  have an intro and a sign-off. */
export const FALLBACK_INTROS = [
  "Here's your forecast.",
  "Today's forecast…",
  "The forecast calls for…",
  "Here's your weather forecast.",
];

export const FALLBACK_SIGNOFFS = [
  "That's your forecast.",
];

const LABEL_DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const localDayOf = (iso: string): string => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Day after an ISO date ("YYYY-MM-DD"). Noon anchor dodges DST edges. */
const nextDayOf = (isoDate: string): string => {
  const d = new Date(`${isoDate}T12:00:00`);
  d.setDate(d.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/**
 * Label a period from the AIR date's perspective, never the compose date's.
 *
 * WHY: NWS period names are relative to fetch time. A script composed Sunday
 * for Monday morning would otherwise open with "Tonight" (Sunday night —
 * already over when it airs) and call the listener's today "Monday". Labels
 * must read correctly during the covered window:
 *   night ending on the covered morning → "Early this morning"
 *   covered date's daytime             → "Today" ("This afternoon" past noon)
 *   covered date's night               → "Tonight"
 *   the day after the covered date     → "Tomorrow" / "Tomorrow night"
 *   later days                         → "Friday" / "Friday night"
 */
export const periodLabel = (p: NwsPeriod, coveredDate: string): string => {
  const startDay = localDayOf(p.startTime);
  const tomorrow = nextDayOf(coveredDate);
  if (!p.isDaytime) {
    if (localDayOf(p.endTime) === coveredDate) return "Early this morning";
    if (startDay === coveredDate) return "Tonight";
    // "Tomorrow night" reads more naturally than the weekday for the very
    // next day (user 2026-07-24); named weekdays resume the day after.
    if (startDay === tomorrow) return "Tomorrow night";
    return `${LABEL_DAY_NAMES[new Date(p.startTime).getDay()]} night`;
  }
  if (startDay === coveredDate) {
    return new Date(p.startTime).getHours() >= 12 ? "This afternoon" : "Today";
  }
  if (startDay === tomorrow) return "Tomorrow";
  return LABEL_DAY_NAMES[new Date(p.startTime).getDay()];
};

/**
 * The single biggest day-to-day high swing of 10°+ gets a spoken flag —
 * "an unflagged ten-degree swing is the most common failure in automated
 * weather copy: the number is in the script but the story is not"
 *. Baseline is the FIRST daytime period; nights never
 * flag (lows swing routinely). One flag per script, largest swing wins.
 */
export const trendFlag = (
  selected: NwsPeriod[]
): { index: number; word: string } | null => {
  const dayIdxs = selected
    .map((p, i) => (p.isDaytime ? i : -1))
    .filter((i) => i !== -1);
  if (dayIdxs.length < 2) return null;
  const baseline = selected[dayIdxs[0]].temperature;
  let best: { index: number; diff: number } | null = null;
  for (const i of dayIdxs.slice(1)) {
    const diff = selected[i].temperature - baseline;
    if (Math.abs(diff) < 10) continue;
    if (!best || Math.abs(diff) > Math.abs(best.diff)) best = { index: i, diff };
  }
  if (!best) return null;
  const word =
    best.diff > 0 ? (selected[best.index].temperature >= 90 ? "hot" : "warmer") : "much cooler";
  return { index: best.index, word };
};

/**
 * One alert → one spoken lead sentence, including
 * multi-county coverage:
 *   "A Heat Advisory is in effect until 8 PM this evening."
 *   "A Flood Warning is in effect for Blue Earth and Nicollet counties until …"
 *
 * WHY not areaDesc: NWS area strings are semicolon-chained county lists
 * ("Wise; Denton; Collin; Hunt; …") — unreadable on air. Names come from the
 * caller's per-county alert query instead, which yields an exact
 * county→alert map that `affectedZones` cannot: alerts are issued against
 * Z-type (public) zones while settings store C-type (county) zones, so the
 * two sets never intersect directly.
 *
 * The area clause appears ONLY when the alert covers some of the selected
 * counties. Naming all of them adds read time and no information, and under
 * legacy point-based coverage `coversAll` is always true — so those installs
 * read exactly as they did before multi-county support existed.
 *
 * End times on the covered date use daypart words ("this evening"); later
 * ones name the weekday.
 */
export const alertSentence = (
  alert: WeatherAlert,
  coveredDate: string,
  areaNoun = ""
): string => {
  const article = /^[aeiou]/i.test(alert.event) ? "An" : "A";
  const area =
    !alert.coversAll && alert.counties.length > 0
      ? ` for ${formatAreaList(alert.counties, areaNoun)}`
      : "";
  const lead = `${article} ${alert.event} is in effect${area}`;
  if (!alert.ends) return `${lead}.`;

  const end = new Date(alert.ends);
  const h = end.getHours();
  const min = end.getMinutes();
  const timeStr =
    h === 0 && min === 0 ? "midnight"
    : h === 12 && min === 0 ? "noon"
    : `${h % 12 === 0 ? 12 : h % 12}${min ? `:${String(min).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;

  if (localDayOf(alert.ends) === coveredDate) {
    const daypartWord = h < 12 ? "this morning" : h < 17 ? "this afternoon" : "this evening";
    return `${lead} until ${timeStr} ${daypartWord}.`;
  }
  // Day after the covered date reads "tomorrow" — consistent with period labels.
  if (localDayOf(alert.ends) === nextDayOf(coveredDate)) {
    return `${lead} until ${timeStr} tomorrow.`;
  }
  return `${lead} until ${timeStr} ${LABEL_DAY_NAMES[end.getDay()]}.`;
};

/** Cross-period suppression flags — gusts/amounts are said once per script. */
interface RenderFlags {
  suppressGust: boolean;
  suppressAmount: boolean;
  suppressComfort: boolean;
  /** Remaining "skies" flourishes allowed in the script (see renderCloud). */
  skiesBudget: number;
  /** Previous period's precip phrase (sans timing) — repeats are suppressed. */
  prevPrecip: string | null;
}

// ── Phrase variety tables ────────────────────────────────────────────────────
// WHY: with one sentence mold, "under … skies" echoed in every period. Each
// period picks its variants by (period index + rotation seed) — deterministic
// for a given script, different across positions AND across consecutive
// deliveries. Guidelines explicitly bless this: "Sometimes mention cloud
// conditions first and sometimes temperature."

/** Cloud clause position within its sentence. */
type CloudForm = "full" | "lead" | "tail";

/**
 * Render a sky-cover clause. "skies" is a flourish, not the default (user
 * 2026-07-24: "a lot of skies"). Plain adjective forms — "mostly sunny",
 * "and partly cloudy" — carry the script; at most ONE "skies" survives per
 * script, tracked in RenderFlags.skiesBudget so the cap holds across periods
 * like gust/amount suppression. Rotation still decides WHERE that one lands.
 */
const renderCloud = (
  cloudLower: string,
  form: CloudForm,
  seedIdx: number,
  flags: RenderFlags
): string => {
  // seedIdx % 3 === 0 → this position would like a "skies" flourish; the
  // budget decides whether it actually gets one.
  const wantsSkies = seedIdx % 3 === 0 && flags.skiesBudget > 0;
  if (wantsSkies) {
    flags.skiesBudget -= 1;
    if (form === "tail") {
      return pickV([`under ${cloudLower} skies`, `with ${cloudLower} skies`], seedIdx);
    }
    return `${cloudLower} skies`;
  }
  return form === "tail" ? `and ${cloudLower}` : cloudLower;
};

const DAY_TEMP_FULL = [
  (t: string) => `a high near ${t}`,
  (t: string) => `a high of ${t}`,
];
// Close-in periods say "of/near" only — "around" concedes uncertainty the
// forecast doesn't have yet, and "down to" is banned outright (reads as
// editorializing). Later periods may relax to "around" and range forms.
const NIGHT_TEMP_FULL = [
  (t: string) => `a low near ${t}`,
  (t: string) => `a low of ${t}`,
];
const DAY_TEMP_SHORT = [
  (t: string) => `${t} degrees`,
  (t: string) => `a high near ${t}`,
  (t: string) => `highs around ${t}`,
];
const NIGHT_TEMP_SHORT = [
  (t: string) => `a low near ${t}`,
  (t: string) => `lows around ${t}`,
];

const pickV = <T,>(variants: T[], seedIdx: number): T => variants[seedIdx % variants.length];

/** One period → one flowing sentence following the guideline ordering. */
const renderPeriod = (
  p: NwsPeriod,
  idx: number,
  label: string,
  flags: RenderFlags,
  seed: number,
  trendWord: string | null = null,
  month = 0
): string => {
  const seedIdx = idx + Math.abs(seed);
  const cloud = cloudCondition(p);
  const cloudLower = cloud ? `${cloud.charAt(0).toLowerCase()}${cloud.slice(1)}` : null;
  // Precip: suppress when identical to the previous period's phrase — NWS
  // repeats "a slight chance of showers and thunderstorms" across every
  // period and echoing it is tedious and blows the read budget (user
  // 2026-07-24). Re-stated when the wording changes or after a clear gap.
  const precipBase = precipPhrase(p.probabilityOfPrecipitation, `${p.shortForecast} ${p.detailedForecast}`);
  const precip = precipBase !== null && precipBase === flags.prevPrecip ? null : precipBase;
  flags.prevPrecip = precipBase;
  const roundedTemp = roundTemperature(p.temperature);
  const temp = spokenTemp(roundedTemp);
  const gust = flags.suppressGust ? null : gustPhrase(p);
  const amount = flags.suppressAmount ? null : amountPhrase(p);
  const comfort = flags.suppressComfort ? null : comfortPhrase(p, month);
  // Trend flag reads as a breath after the day name: "Friday, hot — sunny…".
  const lead = trendWord ? `${label}, ${trendWord} — ` : `${label}, `;

  // First two periods: fuller sentences. Later ones: compressed (guidelines:
  // "Tomorrow, 85 degrees under sunny skies" style brevity).
  if (idx < 2) {
    const parts: string[] = [];
    if (cloudLower) parts.push(renderCloud(cloudLower, "full", seedIdx, flags));
    if (precip) {
      // Timing rides with the precip phrase in full sentences only —
      // compressed periods drop it to protect the ≤30-second read budget.
      // No comma before the timing: "showers and thunderstorms after 1 AM"
      // reads as one clause, not a list (user 2026-07-24).
      const timing = precipTiming(p.detailedForecast);
      const precipLower = precip.charAt(0).toLowerCase() + precip.slice(1);
      parts.push(timing ? `${precipLower} ${timing}` : precipLower);
    }
    parts.push(pickV(p.isDaytime ? DAY_TEMP_FULL : NIGHT_TEMP_FULL, seedIdx)(temp));
    if (comfort) parts.push(comfort);
    if (gust) parts.push(gust.charAt(0).toLowerCase() + gust.slice(1));
    let sentence = `${lead}${parts.join(", ")}.`;
    if (amount) sentence += ` ${amount}.`;
    return sentence;
  }

  const bits: string[] = [];
  if (precip) bits.push(precip.charAt(0).toLowerCase() + precip.slice(1));
  // Day-3+ tier: range wording joins the rotation when the temp supports it.
  const range = tempRangePhrase(roundedTemp, p.isDaytime);
  const shortVariants = [...(p.isDaytime ? DAY_TEMP_SHORT : NIGHT_TEMP_SHORT)];
  if (range) shortVariants.push(() => range);
  const tempBit = pickV(shortVariants, seedIdx)(temp);
  // Alternate cloud-first / temperature-first sentence shapes.
  if (cloudLower && seedIdx % 2 === 1) {
    bits.push(renderCloud(cloudLower, "lead", seedIdx, flags), tempBit);
  } else {
    bits.push(tempBit);
    if (cloudLower) bits.push(renderCloud(cloudLower, "tail", seedIdx, flags));
  }
  if (comfort) bits.push(comfort);
  if (gust) bits.push(gust.charAt(0).toLowerCase() + gust.slice(1));
  return `${lead}${bits.join(", ")}.`;
};

export interface ComposeArgs {
  periods: NwsPeriod[];
  daypart: WeatherDaypart;
  /** Time-of-day greeting for the covered block; "" skips it (spanning
   *  weekend blocks air across two blocks, so none fits). */
  greeting: string;
  /** Editable pools — each script picks ONE of each by rotation (v2:
   *  variants rotate to keep scripts fresh, they never stack). */
  intros: string[];
  signoffs: string[];
  introIndex: number;
  signoffIndex: number;
  /** Seasonal clock-change reminder, appended to every script while on. */
  dstReminder: boolean;
  /** Active NWS alerts (most severe first). The first one or two open the
   *  forecast body before any period. Optional — omit/empty for none. */
  alerts?: WeatherAlert[];
  /** Spoken noun for the alert area clause ("counties", "parishes", …).
   *  Omitted or "" renders a bare name list. */
  areaNoun?: string;
}

/** Pick from a pool by rotation index, falling back when the pool is empty. */
const pick = (pool: string[], index: number, fallback: string[]): string => {
  const cleaned = pool.map((s) => s.trim()).filter(Boolean);
  const source = cleaned.length > 0 ? cleaned : fallback;
  return source[Math.abs(index) % source.length];
};

export const composeScript = (args: ComposeArgs): ComposedScript => {
  const selected = selectPeriods(args.periods, args.daypart);
  // No forecast data → no script. A sign-off-only script would look plausible
  // enough to record and air; callers treat empty text as "no script".
  if (selected.length === 0) {
    return {
      text: "",
      wordCount: 0,
      estimatedSeconds: 0,
      daypart: args.daypart,
      periodNames: [],
    };
  }
  let intro = pick(args.intros, args.introIndex, FALLBACK_INTROS);
  // Evening scripts open at Tonight — an intro written as "Today's forecast"
  // would contradict the very next word out of the announcer's mouth.
  if (args.daypart.key === "evening" || args.daypart.key === "sat-evening") {
    intro = intro.replace(/\bToday's\b/g, "Tonight's");
  }
  const signoff = pick(args.signoffs, args.signoffIndex, FALLBACK_SIGNOFFS);

  // Gusts and precip amounts are said once per script, on their first
  // occurrence — NWS repeats them across consecutive periods, and echoing
  // every mention blows the 30-second budget (guidelines: eliminate
  // unnecessary words).
  const flags: RenderFlags = {
    suppressGust: false, suppressAmount: false, suppressComfort: false,
    skiesBudget: 1, // at most one "skies" flourish per script (user 2026-07-24)
    prevPrecip: null,
  };
  const trend = trendFlag(selected);
  // Seasonal gating (wind chill / heat index) keys off the AIR month.
  const month = parseInt(args.daypart.date.slice(5, 7), 10);
  const sentences: string[] = [];
  selected.forEach((p, idx) => {
    const sentence = renderPeriod(
      p, idx, periodLabel(p, args.daypart.date), flags, args.introIndex,
      trend?.index === idx ? trend.word : null,
      month
    );
    if (!flags.suppressGust && gustPhrase(p)) flags.suppressGust = true;
    if (!flags.suppressAmount && amountPhrase(p)) flags.suppressAmount = true;
    if (!flags.suppressComfort && comfortPhrase(p, month)) flags.suppressComfort = true;
    sentences.push(sentence);
  });

  // Active alerts open the body before any period — an alert is the first
  // thing out of the announcer's mouth, and is never dropped for length
  //. Cap at two so a busy alert day can't bury the
  // forecast itself.
  const alertLead = (args.alerts ?? [])
    .slice(0, 2)
    .map((a) => alertSentence(a, args.daypart.date, args.areaNoun ?? ""));
  const body = [...alertLead, ...sentences].join(" ");

  const greeting = args.greeting.trim();
  const opening = greeting ? `${greeting} ${intro}` : intro;
  let text = `${opening}\n\n${body}\n\n${signoff}`;
  if (args.dstReminder) {
    const month = parseInt(args.daypart.date.slice(5, 7), 10);
    const dst = month === 3
      ? "Be sure to set your clocks forward one hour for Daylight Saving Time."
      : "Be sure to set your clocks back one hour for Daylight Saving Time.";
    text += `\n\n${dst}`;
  }

  return {
    text,
    wordCount: text.split(/\s+/).filter(Boolean).length,
    estimatedSeconds: Math.round(estimateReadSeconds(text) * 10) / 10,
    daypart: args.daypart,
    periodNames: selected.map((p) => p.name),
  };
};
