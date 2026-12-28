import { describe, it, expect } from "vitest";
import {
  precipPhrase,
  roundTemperature,
  spokenTemp,
  tempRangePhrase,
  trendFlag,
  precipTiming,
  comfortPhrase,
  alertSentence,
  cloudCondition,
  gustPhrase,
  amountPhrase,
  estimateReadSeconds,
  selectPeriods,
  composeScript,
  periodLabel,
} from "../main/services/weather/scriptComposer";
import { getDaypartForKey, getDaypartForDate } from "../shared/weatherDayparts";
import type { NwsPeriod } from "../shared/weatherTypes";

const period = (over: Partial<NwsPeriod>): NwsPeriod => ({
  name: "Today", startTime: "2026-07-15T06:00:00-05:00", endTime: "2026-07-15T18:00:00-05:00",
  isDaytime: true, temperature: 80, probabilityOfPrecipitation: null,
  windSpeed: "5 mph", windGust: null, shortForecast: "Sunny", detailedForecast: "Sunny, with a high near 80.",
  ...over,
});

describe("precipPhrase — the word ladder", () => {
  const t = (pop: number | null, text: string, expected: string | null) =>
    expect(precipPhrase(pop, text)).toBe(expected);

  it("omits below 10%", () => { t(0, "showers", null); t(9, "showers", null); });
  it("10–34% → slight chance", () => {
    t(10, "A chance of showers.", "A slight chance of showers");
    t(34, "A chance of showers.", "A slight chance of showers");
  });
  it("35–64% → a chance", () => {
    t(35, "Showers likely.", "A chance of showers");
    t(64, "Showers likely.", "A chance of showers");
  });
  it("65–84% → a good chance", () => { t(65, "Showers.", "A good chance of showers"); t(84, "Showers.", "A good chance of showers"); });
  it("≥85% → the event itself", () => {
    t(90, "Showers and thunderstorms.", "Showers and thunderstorms");
    t(100, "Snow.", "Snow");
  });
  it("null pop → omit", () => { t(null, "Sunny.", null); });
  it("detects thunderstorms + showers combined", () => {
    t(50, "Showers and thunderstorms likely.", "A chance of showers and thunderstorms");
  });
  it("keeps snow in mixed rain/snow shower events (MINOR-5)", () => {
    // Shoulder-season staple; dropping "snow" would mislead drivers.
    t(50, "Rain And Snow Showers", "A chance of rain and snow showers");
    t(50, "Snow Showers Likely", "A chance of snow showers");
  });
});

describe("roundTemperature", () => {
  it("rounds to nearest 5 normally", () => {
    expect(roundTemperature(97)).toBe(95);
    expect(roundTemperature(73)).toBe(75);
    expect(roundTemperature(62)).toBe(60);
  });
  it("keeps exact temps in the 28–36 freezing band", () => {
    expect(roundTemperature(28)).toBe(28);
    expect(roundTemperature(33)).toBe(33);
    expect(roundTemperature(36)).toBe(36);
  });
  it("rounds just outside the band", () => {
    expect(roundTemperature(27)).toBe(25);
    expect(roundTemperature(37)).toBe(35);
  });
});

describe("spokenTemp — below-zero reads as 'below', never a minus sign", () => {
  it("renders negatives as 'N below'", () => {
    expect(spokenTemp(-10)).toBe("10 below");
    expect(spokenTemp(-5)).toBe("5 below");
  });
  it("renders zero and positives as plain numerals", () => {
    expect(spokenTemp(0)).toBe("0");
    expect(spokenTemp(75)).toBe("75");
  });
  it("keeps '-' out of composed scripts (announcer cannot read a minus sign)", () => {
    const midday = getDaypartForKey("midday", new Date(2026, 0, 15, 12));
    const jan = (over: Partial<NwsPeriod>) => period({
      startTime: "2026-01-15T06:00:00-06:00", endTime: "2026-01-15T18:00:00-06:00",
      shortForecast: "Sunny", detailedForecast: "Sunny and cold.", ...over,
    });
    const result = composeScript({
      greeting: "", intros: [], signoffs: [], introIndex: 0, signoffIndex: 0, dstReminder: false,
      daypart: midday,
      periods: [
        jan({ name: "Today", temperature: -2 }),
        jan({ name: "Tonight", isDaytime: false, temperature: -12, startTime: "2026-01-15T18:00:00-06:00", endTime: "2026-01-16T06:00:00-06:00" }),
        jan({ name: "Friday", temperature: -8, startTime: "2026-01-16T06:00:00-06:00", endTime: "2026-01-16T18:00:00-06:00" }),
      ],
    });
    expect(result.text).not.toMatch(/-\d/);
    expect(result.text).toMatch(/10 below/); // -12 rounds to -10
  });
});

describe("tempRangePhrase — day-3+ confidence ranges", () => {
  it("maps rounded temps to low/mid/upper decade bands", () => {
    expect(tempRangePhrase(95, true)).toBe("highs in the mid 90s");
    expect(tempRangePhrase(65, false)).toBe("lows in the mid 60s");
    expect(tempRangePhrase(33, true)).toBe("highs in the low 30s"); // exact road-band temp
    expect(tempRangePhrase(28, false)).toBe("lows in the upper 20s");
  });
  it("declines temps near or below zero where range wording reads oddly", () => {
    expect(tempRangePhrase(5, true)).toBeNull();
    expect(tempRangePhrase(0, false)).toBeNull();
    expect(tempRangePhrase(-10, false)).toBeNull();
  });
});

describe("hybrid temperature tiers", () => {
  const jul = (over: Partial<NwsPeriod>) => period(over);
  const fivePeriods = (): NwsPeriod[] => [
    jul({ name: "Today", temperature: 82 }),
    jul({ name: "Tonight", isDaytime: false, temperature: 63, startTime: "2026-07-15T18:00:00-05:00", endTime: "2026-07-16T06:00:00-05:00", shortForecast: "Mostly Clear", detailedForecast: "Mostly clear." }),
    jul({ name: "Thursday", temperature: 87, startTime: "2026-07-16T06:00:00-05:00", endTime: "2026-07-16T18:00:00-05:00" }),
    jul({ name: "Thursday Night", isDaytime: false, temperature: 67, startTime: "2026-07-16T18:00:00-05:00", endTime: "2026-07-17T06:00:00-05:00", shortForecast: "Partly Cloudy", detailedForecast: "Partly cloudy." }),
    jul({ name: "Friday", temperature: 88, startTime: "2026-07-17T06:00:00-05:00", endTime: "2026-07-17T18:00:00-05:00" }),
  ];
  const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
  const argsFor = (seed: number) => ({
    greeting: "", intros: [], signoffs: [], introIndex: seed, signoffIndex: 0, dstReminder: false,
    daypart: midday, periods: fivePeriods(),
  });

  it("never says 'down to' at any rotation seed (banned)", () => {
    for (let seed = 0; seed < 6; seed++) {
      expect(composeScript(argsFor(seed)).text).not.toMatch(/down to/i);
    }
  });

  it("first two periods stick to of/near — no 'around' while confidence is high", () => {
    for (let seed = 0; seed < 6; seed++) {
      const body = composeScript(argsFor(seed)).text.split("\n\n")[1];
      const firstTwo = body.split(". ").slice(0, 2).join(". ");
      expect(firstTwo).not.toMatch(/around/i);
    }
  });

  it("later periods rotate range forms in ('highs in the mid 80s')", () => {
    const texts = Array.from({ length: 6 }, (_, seed) => composeScript(argsFor(seed)).text);
    expect(texts.some((t) => /in the (low|mid|upper) \d0s/.test(t))).toBe(true);
  });
});

describe("trendFlag — a 10° swing is a story, not just a number", () => {
  const mk = (temps: Array<[string, number, boolean]>): NwsPeriod[] =>
    temps.map(([name, temperature, isDaytime], i) => period({
      name, temperature, isDaytime,
      startTime: `2026-07-${15 + Math.floor(i / 2)}T${isDaytime ? "06" : "18"}:00:00-05:00`,
      endTime: `2026-07-${15 + Math.floor((i + 1) / 2)}T${isDaytime ? "18" : "06"}:00:00-05:00`,
    }));

  it("flags a warming swing of 10+ as 'warmer' (or 'hot' at 90+)", () => {
    expect(trendFlag(mk([["Today", 75, true], ["Tonight", 60, false], ["Thursday", 86, true]])))
      .toEqual({ index: 2, word: "warmer" });
    expect(trendFlag(mk([["Today", 78, true], ["Tonight", 62, false], ["Thursday", 92, true]])))
      .toEqual({ index: 2, word: "hot" });
  });

  it("flags a cooling swing as 'much cooler'", () => {
    expect(trendFlag(mk([["Today", 88, true], ["Tonight", 60, false], ["Thursday", 72, true]])))
      .toEqual({ index: 2, word: "much cooler" });
  });

  it("stays silent under 10° and never flags night periods", () => {
    expect(trendFlag(mk([["Today", 80, true], ["Tonight", 55, false], ["Thursday", 88, true]]))).toBeNull();
    expect(trendFlag(mk([["Tonight", 70, false], ["Wednesday Night", 50, false]]))).toBeNull();
  });

  it("flags only the LARGEST swing when several qualify", () => {
    const flag = trendFlag(mk([
      ["Today", 75, true], ["Tonight", 60, false],
      ["Thursday", 86, true], ["Thursday Night", 62, false],
      ["Friday", 91, true],
    ]));
    expect(flag).toEqual({ index: 4, word: "hot" });
  });

  it("renders the flag inside the composed sentence", () => {
    const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
    const result = composeScript({
      greeting: "", intros: [], signoffs: [], introIndex: 0, signoffIndex: 0, dstReminder: false,
      daypart: midday,
      periods: [
        period({ name: "Today", temperature: 74 }),
        period({ name: "Tonight", isDaytime: false, temperature: 60, startTime: "2026-07-15T18:00:00-05:00", endTime: "2026-07-16T06:00:00-05:00", shortForecast: "Mostly Clear", detailedForecast: "Mostly clear." }),
        period({ name: "Thursday", temperature: 78, startTime: "2026-07-16T06:00:00-05:00", endTime: "2026-07-16T18:00:00-05:00" }),
        period({ name: "Thursday Night", isDaytime: false, temperature: 64, startTime: "2026-07-16T18:00:00-05:00", endTime: "2026-07-17T06:00:00-05:00", shortForecast: "Partly Cloudy", detailedForecast: "Partly cloudy." }),
        period({ name: "Friday", temperature: 91, startTime: "2026-07-17T06:00:00-05:00", endTime: "2026-07-17T18:00:00-05:00" }),
      ],
    });
    expect(result.text).toMatch(/Friday, hot — /);
    // One flag max, on the largest swing only.
    expect((result.text.match(/ — /g) ?? []).length).toBe(1);
  });
});

describe("precipTiming — NWS timing is the actionable part", () => {
  it("extracts 'mainly after Xpm' style timing, normalized for the ear", () => {
    expect(precipTiming("A chance of showers and thunderstorms, mainly after 2pm.")).toBe("mainly after 2 PM");
    expect(precipTiming("A chance of rain before 10am. Cloudy.")).toBe("before 10 AM");
  });
  it("handles noon and midnight words", () => {
    expect(precipTiming("Showers likely, mainly before noon.")).toBe("mainly before noon");
    expect(precipTiming("A slight chance of showers after midnight.")).toBe("after midnight");
  });
  it("returns null when the forecast gives no timing", () => {
    expect(precipTiming("Showers likely. Mostly cloudy, with a high near 79.")).toBeNull();
  });

  const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
  const baseArgs = { greeting: "", intros: [], signoffs: [], introIndex: 0, signoffIndex: 0, dstReminder: false, daypart: midday };

  it("appends timing to the precip phrase in full-sentence periods", () => {
    const result = composeScript({
      ...baseArgs,
      periods: [period({
        probabilityOfPrecipitation: 50,
        shortForecast: "Chance Showers And Thunderstorms",
        detailedForecast: "A chance of showers and thunderstorms, mainly after 2pm. Mostly cloudy, with a high near 80.",
      })],
    });
    // Timing reads as one clause with the precip — no comma between them.
    expect(result.text).toMatch(/a chance of showers and thunderstorms mainly after 2 PM/);
  });

  it("drops timing in compressed periods to protect the read budget", () => {
    const result = composeScript({
      ...baseArgs,
      periods: [
        period({ name: "Today" }),
        period({ name: "Tonight", isDaytime: false, startTime: "2026-07-15T18:00:00-05:00", endTime: "2026-07-16T06:00:00-05:00", shortForecast: "Mostly Clear", detailedForecast: "Mostly clear." }),
        period({
          name: "Thursday", startTime: "2026-07-16T06:00:00-05:00", endTime: "2026-07-16T18:00:00-05:00",
          probabilityOfPrecipitation: 50,
          shortForecast: "Chance Showers",
          detailedForecast: "A chance of showers, mainly after 2pm. Partly sunny, with a high near 80.",
        }),
      ],
    });
    expect(result.text).toMatch(/a chance of showers/);
    expect(result.text).not.toMatch(/mainly after/);
  });
});

describe("comfortPhrase — wind chill and heat index, seasonal and thresholded", () => {
  it("speaks wind chill in winter when it runs 10°+ below the actual temp", () => {
    const p = period({ temperature: -5, detailedForecast: "Sunny and cold. Wind chill values as low as -22." });
    expect(comfortPhrase(p, 1)).toBe("a wind chill near 20 below");
  });
  it("stays silent when wind chill is within 10° of actual", () => {
    const p = period({ temperature: 20, detailedForecast: "Wind chill values as low as 12." });
    expect(comfortPhrase(p, 1)).toBeNull();
  });
  it("ignores wind chill outside November–March", () => {
    const p = period({ temperature: 40, detailedForecast: "Wind chill values as low as 25." });
    expect(comfortPhrase(p, 7)).toBeNull();
  });
  it("speaks heat index in summer at 95+ (rounded per station rule)", () => {
    const p = period({ temperature: 95, detailedForecast: "Sunny and hot. Heat index values as high as 102." });
    expect(comfortPhrase(p, 7)).toBe("feeling closer to 100");
  });
  it("stays silent below the 95° heat-index threshold and outside June–August", () => {
    expect(comfortPhrase(period({ temperature: 90, detailedForecast: "Heat index values as high as 94." }), 7)).toBeNull();
    expect(comfortPhrase(period({ temperature: 90, detailedForecast: "Heat index values as high as 102." }), 3)).toBeNull();
  });
  it("never attaches heat index to a night period (a 75° low can't 'feel like 100')", () => {
    const night = period({ isDaytime: false, temperature: 75, detailedForecast: "Muggy. Heat index values as high as 101." });
    expect(comfortPhrase(night, 7)).toBeNull();
  });

  it("is said once per script, on the first qualifying period", () => {
    const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
    const hot = "Sunny and hot. Heat index values as high as 101.";
    const result = composeScript({
      greeting: "", intros: [], signoffs: [], introIndex: 0, signoffIndex: 0, dstReminder: false,
      daypart: midday,
      periods: [
        period({ name: "Today", temperature: 96, detailedForecast: hot }),
        period({ name: "Tonight", isDaytime: false, temperature: 78, startTime: "2026-07-15T18:00:00-05:00", endTime: "2026-07-16T06:00:00-05:00", shortForecast: "Mostly Clear", detailedForecast: "Mostly clear." }),
        period({ name: "Thursday", temperature: 97, startTime: "2026-07-16T06:00:00-05:00", endTime: "2026-07-16T18:00:00-05:00", detailedForecast: hot }),
      ],
    });
    expect((result.text.match(/feeling closer to 100/g) ?? []).length).toBe(1);
    // First qualifying period carries it.
    expect(result.text.split(". ")[0]).toMatch(/feeling closer to 100/);
  });

  it("attaches heat index to the daytime high, skipping a night period that carries it", () => {
    // Evening cut: the script opens on Tonight (a night period). It carries
    // heat-index text but must not take it — it lands on Tomorrow's high.
    const evening = getDaypartForDate("evening", "2026-07-15");
    const hot = "Hot and humid. Heat index values as high as 101.";
    const result = composeScript({
      greeting: "", intros: [], signoffs: [], introIndex: 0, signoffIndex: 0, dstReminder: false,
      daypart: evening,
      periods: [
        period({ name: "Tonight", isDaytime: false, temperature: 76, startTime: "2026-07-15T18:00:00-05:00", endTime: "2026-07-16T06:00:00-05:00", shortForecast: "Partly Cloudy", detailedForecast: `Partly cloudy. ${hot}` }),
        period({ name: "Wednesday", temperature: 96, startTime: "2026-07-16T06:00:00-05:00", endTime: "2026-07-16T18:00:00-05:00", shortForecast: "Sunny", detailedForecast: `Sunny. ${hot}` }),
      ],
    });
    // The comfort phrase sits in the daytime sentence, not the night one.
    const sentences = result.text.split("\n\n")[1].split(". ");
    expect(sentences[0]).not.toMatch(/feeling closer to/); // Tonight (night)
    expect(result.text).toMatch(/feeling closer to 100/);  // present on the daytime high
  });
});

describe("precip repetition — say it once, not every period (user 2026-07-24)", () => {
  const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
  const baseArgs = { greeting: "", intros: [], signoffs: [], introIndex: 0, signoffIndex: 0, dstReminder: false, daypart: midday };
  const stormy = (name: string, over: Partial<NwsPeriod>): NwsPeriod => period({
    name, probabilityOfPrecipitation: 30,
    shortForecast: "Slight Chance Showers And Thunderstorms",
    detailedForecast: "A slight chance of showers and thunderstorms.",
    ...over,
  });

  it("does not repeat an identical precip phrase across consecutive periods", () => {
    const result = composeScript({
      ...baseArgs,
      periods: [
        stormy("Today", {}),
        stormy("Tonight", { isDaytime: false, startTime: "2026-07-15T18:00:00-05:00", endTime: "2026-07-16T06:00:00-05:00" }),
        stormy("Thursday", { startTime: "2026-07-16T06:00:00-05:00", endTime: "2026-07-16T18:00:00-05:00" }),
        stormy("Thursday Night", { isDaytime: false, startTime: "2026-07-16T18:00:00-05:00", endTime: "2026-07-17T06:00:00-05:00" }),
        stormy("Friday", { startTime: "2026-07-17T06:00:00-05:00", endTime: "2026-07-17T18:00:00-05:00" }),
      ],
    });
    expect((result.text.match(/chance of showers and thunderstorms/g) ?? []).length).toBe(1);
  });

  it("re-states precip when the wording changes", () => {
    const result = composeScript({
      ...baseArgs,
      periods: [
        stormy("Today", {}), // slight chance of showers and thunderstorms
        stormy("Tonight", { isDaytime: false, startTime: "2026-07-15T18:00:00-05:00", endTime: "2026-07-16T06:00:00-05:00" }), // same → suppressed
        period({ name: "Thursday", startTime: "2026-07-16T06:00:00-05:00", endTime: "2026-07-16T18:00:00-05:00", probabilityOfPrecipitation: 70, shortForecast: "Showers Likely", detailedForecast: "Showers likely." }), // different → shown
      ],
    });
    expect((result.text.match(/slight chance of showers and thunderstorms/g) ?? []).length).toBe(1);
    expect(result.text).toMatch(/good chance of showers/); // the changed, higher-probability wording returns
  });
});

describe("alerts lead — an active alert is the first thing out of the announcer's mouth", () => {
  const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
  const baseArgs = {
    greeting: "", intros: [], signoffs: [], introIndex: 0, signoffIndex: 0, dstReminder: false,
    daypart: midday, periods: [period({})],
  };

  // `counties: [], coversAll: true` IS the legacy point-based shape. These
  // assertions doubling as a regression guard is the point: multi-county
  // support must not change a single word for installs that never pick counties.
  const legacy = { counties: [] as string[], coversAll: true };

  it("phrases a same-day expiration in plain daypart language", () => {
    expect(alertSentence({ event: "Heat Advisory", severity: "Moderate", ends: "2026-07-15T20:00:00-05:00", ...legacy }, "2026-07-15"))
      .toBe("A Heat Advisory is in effect until 8 PM this evening.");
    expect(alertSentence({ event: "Dense Fog Advisory", severity: "Minor", ends: "2026-07-15T09:00:00-05:00", ...legacy }, "2026-07-15"))
      .toBe("A Dense Fog Advisory is in effect until 9 AM this morning.");
  });

  it("names the weekday for expirations beyond tomorrow, and uses 'An' before vowels", () => {
    // 2026-07-17 is two days after the covered 2026-07-15 → weekday name.
    expect(alertSentence({ event: "Excessive Heat Warning", severity: "Severe", ends: "2026-07-17T06:00:00-05:00", ...legacy }, "2026-07-15"))
      .toBe("An Excessive Heat Warning is in effect until 6 AM Friday.");
  });

  it("says 'tomorrow' for an expiration the day after the covered date", () => {
    // Consistent with the body labeling the next day "Tomorrow" (user 2026-07-24).
    expect(alertSentence({ event: "Extreme Heat Watch", severity: "Severe", ends: "2026-07-16T21:00:00-05:00", ...legacy }, "2026-07-15"))
      .toBe("An Extreme Heat Watch is in effect until 9 PM tomorrow.");
  });

  it("copes with alerts that carry no end time", () => {
    expect(alertSentence({ event: "Severe Thunderstorm Watch", severity: "Severe", ends: null, ...legacy }, "2026-07-15"))
      .toBe("A Severe Thunderstorm Watch is in effect.");
  });

  it("opens the forecast body with the alert, before any period", () => {
    const result = composeScript({
      ...baseArgs,
      alerts: [{ event: "Heat Advisory", severity: "Moderate", ends: "2026-07-15T20:00:00-05:00", ...legacy }],
    });
    const body = result.text.split("\n\n")[1];
    expect(body.startsWith("A Heat Advisory is in effect")).toBe(true);
    expect(body.indexOf("Heat Advisory")).toBeLessThan(body.indexOf("Today,"));
  });

  it("caps the lead at two alerts", () => {
    const result = composeScript({
      ...baseArgs,
      alerts: [
        { event: "Excessive Heat Warning", severity: "Severe", ends: null, ...legacy },
        { event: "Heat Advisory", severity: "Moderate", ends: null, ...legacy },
        { event: "Air Quality Alert", severity: "Minor", ends: null, ...legacy },
      ],
    });
    expect(result.text).toMatch(/Excessive Heat Warning/);
    expect(result.text).toMatch(/Heat Advisory/);
    expect(result.text).not.toMatch(/Air Quality Alert/);
  });

  it("composes normally when alerts are absent or empty", () => {
    expect(composeScript({ ...baseArgs, alerts: [] }).text).not.toMatch(/in effect/);
    expect(composeScript(baseArgs).text).not.toMatch(/in effect/);
  });

  describe("area clause for multi-county coverage", () => {
    const base = { event: "Flood Warning", severity: "Severe", ends: null as string | null };

    // Naming every county adds read time and no information — if it covers
    // everyone, "in effect" already means "here".
    it("omits the area when the alert covers every selected county", () => {
      expect(alertSentence({ ...base, counties: ["Blue Earth", "Nicollet"], coversAll: true }, "2026-08-04", "counties"))
        .toBe("A Flood Warning is in effect.");
    });

    it("names counties when coverage is partial", () => {
      expect(alertSentence({ ...base, counties: ["Blue Earth", "Nicollet"], coversAll: false }, "2026-08-04", "counties"))
        .toBe("A Flood Warning is in effect for Blue Earth and Nicollet counties.");
    });

    it("places the area clause before the end time", () => {
      const a = {
        event: "Winter Storm Warning", severity: "Severe",
        ends: "2026-08-04T20:00:00-05:00", counties: ["Brown"], coversAll: false,
      };
      expect(alertSentence(a, "2026-08-04", "counties"))
        .toBe("A Winter Storm Warning is in effect for Brown County until 8 PM this evening.");
    });

    it("renders a bare list for territories", () => {
      expect(alertSentence({ ...base, counties: ["San Juan", "Bayamón"], coversAll: false }, "2026-08-04", ""))
        .toBe("A Flood Warning is in effect for San Juan and Bayamón.");
    });

    // Regression guard: legacy point-based installs pass no counties at all.
    it("reads exactly as before when there are no counties", () => {
      expect(alertSentence({ ...base, counties: [], coversAll: false }, "2026-08-04", "counties"))
        .toBe("A Flood Warning is in effect.");
    });

    it("defaults to a bare list when no areaNoun is supplied", () => {
      expect(alertSentence({ ...base, counties: ["Brown"], coversAll: false }, "2026-08-04"))
        .toBe("A Flood Warning is in effect for Brown.");
    });

    it("threads areaNoun through composeScript into the lead", () => {
      const result = composeScript({
        ...baseArgs,
        areaNoun: "parishes",
        alerts: [{ event: "Flood Warning", severity: "Severe", ends: null,
                   counties: ["East Baton Rouge", "Livingston"], coversAll: false }],
      });
      expect(result.text).toMatch(/for East Baton Rouge and Livingston parishes/);
    });
  });
});

describe("cloudCondition", () => {
  it("extracts the sky-cover keyword", () => {
    expect(cloudCondition(period({ shortForecast: "Mostly Cloudy then Chance Showers" }))).toBe("Mostly cloudy");
    expect(cloudCondition(period({ shortForecast: "Partly Sunny" }))).toBe("Partly sunny");
  });
  it("falls back to detailedForecast", () => {
    expect(cloudCondition(period({ shortForecast: "Hot", detailedForecast: "Sunny and hot, with a high near 97." }))).toBe("Sunny");
  });
  it("returns null when no sky keyword exists (e.g. bare 'Snow')", () => {
    expect(cloudCondition(period({ shortForecast: "Snow", detailedForecast: "Snow before noon." }))).toBeNull();
  });
  it("prefers the condition appearing earliest in the text, not keyword priority (IMPORTANT-2)", () => {
    // The announcer leads with the CURRENT sky cover — "then" clauses come later.
    expect(cloudCondition(period({ shortForecast: "Partly Cloudy then Mostly Sunny" }))).toBe("Partly cloudy");
  });
});

describe("gustPhrase — steady wind never mentioned", () => {
  it("mentions gusts at/above 25 mph from windGust field", () => {
    expect(gustPhrase(period({ windGust: "30 mph" }))).toBe("Breezy, with winds gusting to 30 miles per hour");
  });
  it("parses gusts from detailedForecast when windGust is null", () => {
    expect(gustPhrase(period({ windGust: null, detailedForecast: "Windy, with gusts as high as 35 mph." })))
      .toBe("Breezy, with winds gusting to 35 miles per hour");
  });
  it("omits gusts under 25 and steady wind always", () => {
    expect(gustPhrase(period({ windGust: "20 mph" }))).toBeNull();
    expect(gustPhrase(period({ windSpeed: "15 mph", windGust: null }))).toBeNull();
  });
});

describe("amountPhrase", () => {
  it("simplifies rainfall range to spoken upper bound", () => {
    expect(amountPhrase(period({ detailedForecast: "New rainfall amounts between a quarter and half of an inch possible." })))
      .toBe("New rainfall up to half an inch possible");
  });
  it("handles snow accumulation", () => {
    expect(amountPhrase(period({ detailedForecast: "New snow accumulation of 1 to 3 inches possible." })))
      .toBe("New snow up to 3 inches possible");
  });
  it("returns null when no amounts mentioned", () => {
    expect(amountPhrase(period({}))).toBeNull();
  });
  it("handles the tenth-to-quarter rainfall range (IMPORTANT-1)", () => {
    expect(amountPhrase(period({ detailedForecast: "New rainfall amounts between a tenth and quarter of an inch possible." })))
      .toBe("New rainfall up to a quarter of an inch possible");
  });
  it("handles 'less than a tenth of an inch' rainfall (IMPORTANT-1)", () => {
    expect(amountPhrase(period({ detailedForecast: "New rainfall amounts of less than a tenth of an inch possible." })))
      .toBe("New rainfall up to a tenth of an inch possible");
  });
  it("handles 'less than one inch' snow accumulation (MINOR-6)", () => {
    expect(amountPhrase(period({ detailedForecast: "New snow accumulation of less than one inch possible." })))
      .toBe("New snow up to an inch possible");
  });
});

describe("estimateReadSeconds", () => {
  it("estimates at 165 wpm with numbers counted as two words", () => {
    // 33 plain words → 12 s
    const words = Array(33).fill("word").join(" ");
    expect(estimateReadSeconds(words)).toBeCloseTo(12, 0);
    // numeric tokens double: "high 95" = 1 + 2 = 3 words
    expect(estimateReadSeconds("high 95")).toBeGreaterThan(estimateReadSeconds("high hot"));
  });
});

describe("selectPeriods", () => {
  const mkPeriods = (): NwsPeriod[] => [
    period({ name: "Today",          startTime: "2026-07-15T06:00:00-05:00", endTime: "2026-07-15T18:00:00-05:00" }),
    period({ name: "Tonight",        startTime: "2026-07-15T18:00:00-05:00", endTime: "2026-07-16T06:00:00-05:00", isDaytime: false }),
    period({ name: "Thursday",       startTime: "2026-07-16T06:00:00-05:00", endTime: "2026-07-16T18:00:00-05:00" }),
    period({ name: "Thursday Night", startTime: "2026-07-16T18:00:00-05:00", endTime: "2026-07-17T06:00:00-05:00", isDaytime: false }),
    period({ name: "Friday",         startTime: "2026-07-17T06:00:00-05:00", endTime: "2026-07-17T18:00:00-05:00" }),
    period({ name: "Friday Night",   startTime: "2026-07-17T18:00:00-05:00", endTime: "2026-07-18T06:00:00-05:00", isDaytime: false }),
  ];

  it("takes 5 periods starting at the one overlapping the daypart window", () => {
    const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
    const sel = selectPeriods(mkPeriods(), midday);
    expect(sel.map((p) => p.name)).toEqual(["Today", "Tonight", "Thursday", "Thursday Night", "Friday"]);
  });

  it("returns fewer than 5 without error when the feed is short", () => {
    const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
    expect(selectPeriods(mkPeriods().slice(0, 3), midday)).toHaveLength(3);
  });

  it("returns [] for a daypart beyond the feed — never a best-effort slice", () => {
    // v2 review finding: slicing today's periods for an uncovered future day
    // would compose today's weather under the future day's CART window.
    const beyond = getDaypartForDate("midday", "2026-08-01");
    expect(selectPeriods(mkPeriods(), beyond)).toEqual([]);
  });

  it("evening blocks start at Tonight — not the dying hour of Today", () => {
    // NWS "Today" runs 06:00–18:00 and the evening window starts 17:00, so a
    // pure overlap test would lead the 5 PM–midnight forecast with one
    // remaining hour of daytime. Guidelines: evening forecasts open at
    // "tonight through the night after tomorrow night".
    const evening = getDaypartForDate("evening", "2026-07-15");
    const sel = selectPeriods(mkPeriods(), evening);
    expect(sel[0].name).toBe("Tonight");
    expect(sel.map((p) => p.name)).toEqual([
      "Tonight", "Thursday", "Thursday Night", "Friday", "Friday Night",
    ]);
  });

  it("sat-evening anchors at the covered Saturday's night period", () => {
    const satPeriods: NwsPeriod[] = [
      period({ name: "Saturday", startTime: "2026-07-18T06:00:00-05:00", endTime: "2026-07-18T18:00:00-05:00" }),
      period({ name: "Saturday Night", isDaytime: false, startTime: "2026-07-18T18:00:00-05:00", endTime: "2026-07-19T06:00:00-05:00" }),
      period({ name: "Sunday", startTime: "2026-07-19T06:00:00-05:00", endTime: "2026-07-19T18:00:00-05:00" }),
    ];
    const satEvening = getDaypartForDate("sat-evening", "2026-07-18");
    expect(selectPeriods(satPeriods, satEvening)[0].name).toBe("Saturday Night");
  });

  it("morning blocks skip the overnight low; midday keeps its daytime anchor", () => {
    // Morning cuts drop the just-passed overnight period (user 2026-07-24) and
    // open with the covered daytime; midday already anchors on the daytime one.
    const morning = getDaypartForDate("early", "2026-07-16");
    expect(selectPeriods(mkPeriods(), morning)[0].name).toBe("Thursday"); // daytime, not overnight
    const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
    expect(selectPeriods(mkPeriods(), midday)[0].name).toBe("Today");
  });
});

describe("periodLabel — labels are AIR-date relative, not compose-date relative", () => {
  // Covered date: Thursday 2026-07-16. NWS names reflect compose time
  // (Wednesday) and must NOT leak into a pre-record airing Thursday.
  const covered = "2026-07-16";

  it("relabels the overnight period ending on the covered morning", () => {
    // NWS calls this "Tonight" on Wednesday; airing Thursday morning it's
    // the listener's early hours.
    const overnight = period({
      name: "Tonight", isDaytime: false,
      startTime: "2026-07-15T18:00:00-05:00", endTime: "2026-07-16T06:00:00-05:00",
    });
    expect(periodLabel(overnight, covered)).toBe("Early this morning");
  });

  it("relabels the covered date's daytime as Today (This afternoon after noon)", () => {
    const day = period({ name: "Thursday", startTime: "2026-07-16T06:00:00-05:00", endTime: "2026-07-16T18:00:00-05:00" });
    expect(periodLabel(day, covered)).toBe("Today");
    const afternoon = period({ name: "This Afternoon", startTime: "2026-07-16T12:00:00-05:00", endTime: "2026-07-16T18:00:00-05:00" });
    expect(periodLabel(afternoon, covered)).toBe("This afternoon");
  });

  it("labels the covered date's night as Tonight", () => {
    const night = period({ name: "Thursday Night", isDaytime: false, startTime: "2026-07-16T18:00:00-05:00", endTime: "2026-07-17T06:00:00-05:00" });
    expect(periodLabel(night, covered)).toBe("Tonight");
  });

  it("labels the day after the covered date as Tomorrow / Tomorrow night", () => {
    // Covered Thursday → Friday is "tomorrow", not "Friday" (user 2026-07-24).
    const friday = period({ name: "Friday", startTime: "2026-07-17T06:00:00-05:00", endTime: "2026-07-17T18:00:00-05:00" });
    expect(periodLabel(friday, covered)).toBe("Tomorrow");
    const friNight = period({ name: "Friday Night", isDaytime: false, startTime: "2026-07-17T18:00:00-05:00", endTime: "2026-07-18T06:00:00-05:00" });
    expect(periodLabel(friNight, covered)).toBe("Tomorrow night");
  });

  it("names days beyond tomorrow by weekday", () => {
    // Saturday is two days out → still the weekday name.
    const saturday = period({ name: "Saturday", startTime: "2026-07-18T06:00:00-05:00", endTime: "2026-07-18T18:00:00-05:00" });
    expect(periodLabel(saturday, covered)).toBe("Saturday");
    const satNight = period({ name: "Saturday Night", isDaytime: false, startTime: "2026-07-18T18:00:00-05:00", endTime: "2026-07-19T06:00:00-05:00" });
    expect(periodLabel(satNight, covered)).toBe("Saturday night");
  });
});

describe("composeScript — end to end", () => {
  // Baseline v2 args: no greeting, default pools via fallback, DST off.
  const baseArgs = {
    greeting: "",
    intros: [] as string[],
    signoffs: [] as string[],
    introIndex: 0,
    signoffIndex: 0,
    dstReminder: false,
  };

  it("produces intro, 5 periods, sign-off, and a read-time estimate", () => {
    const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
    const result = composeScript({
      ...baseArgs,
      periods: [
        period({ name: "Today", shortForecast: "Mostly Cloudy", detailedForecast: "Showers likely. Mostly cloudy, with a high near 79. Chance of precipitation is 60%. New rainfall amounts between a quarter and half of an inch possible.", temperature: 79, probabilityOfPrecipitation: 60 }),
        period({ name: "Tonight", startTime: "2026-07-15T18:00:00-05:00", endTime: "2026-07-16T06:00:00-05:00", isDaytime: false, temperature: 64, probabilityOfPrecipitation: 20, shortForecast: "Slight Chance Showers", detailedForecast: "A slight chance of showers. Mostly cloudy, with a low around 64." }),
        period({ name: "Thursday", startTime: "2026-07-16T06:00:00-05:00", endTime: "2026-07-16T18:00:00-05:00", temperature: 83, shortForecast: "Sunny", detailedForecast: "Sunny, with a high near 83." }),
        period({ name: "Thursday Night", startTime: "2026-07-16T18:00:00-05:00", endTime: "2026-07-17T06:00:00-05:00", isDaytime: false, temperature: 64, shortForecast: "Mostly Clear", detailedForecast: "Mostly clear, with a low around 64." }),
        period({ name: "Friday", startTime: "2026-07-17T06:00:00-05:00", endTime: "2026-07-17T18:00:00-05:00", temperature: 86, shortForecast: "Sunny", detailedForecast: "Sunny, with a high near 86." }),
      ],
      daypart: midday,
    });
    expect(result.text).toMatch(/That's (your forecast|the latest weather forecast|a look at your weather)\./);
    expect(result.text).toMatch(/high near 80/);      // 79 → 80
    expect(result.text).toMatch(/slight chance/i);    // 20% tonight
    expect(result.text).not.toMatch(/\d+%/);          // never percentages
    expect(result.text).not.toMatch(/mph/);           // no wind (no gusts)
    // Mid-sentence cloud phrases are lowercase ("Today, mostly cloudy…").
    // "skies" is now a capped flourish, so the plain adjective form is expected.
    expect(result.text).toMatch(/Today, mostly cloudy/);
    expect(result.estimatedSeconds).toBeGreaterThan(10);
    expect(result.periodNames[0]).toBe("Today");
  });

  it("relabels a pre-record's periods to the AIR date's perspective", () => {
    // Composed Wednesday for THURSDAY morning. The feed's overnight low is
    // dropped (morning cut), so the script opens with the listener's "Today"
    // (Thursday) and the compose-day's NWS names never leak through.
    const thursdayMorning = getDaypartForDate("early", "2026-07-16");
    const result = composeScript({
      ...baseArgs,
      daypart: thursdayMorning,
      periods: [
        period({ name: "Tonight", isDaytime: false, temperature: 70, startTime: "2026-07-15T18:00:00-05:00", endTime: "2026-07-16T06:00:00-05:00", shortForecast: "Partly Cloudy", detailedForecast: "Partly cloudy, with a low around 70." }),
        period({ name: "Thursday", temperature: 95, startTime: "2026-07-16T06:00:00-05:00", endTime: "2026-07-16T18:00:00-05:00", shortForecast: "Mostly Sunny", detailedForecast: "Mostly sunny, with a high near 95." }),
        period({ name: "Thursday Night", isDaytime: false, temperature: 70, startTime: "2026-07-16T18:00:00-05:00", endTime: "2026-07-17T06:00:00-05:00", shortForecast: "Mostly Clear", detailedForecast: "Mostly clear, with a low around 70." }),
        period({ name: "Friday", temperature: 80, startTime: "2026-07-17T06:00:00-05:00", endTime: "2026-07-17T18:00:00-05:00" }),
        period({ name: "Friday Night", isDaytime: false, temperature: 60, startTime: "2026-07-17T18:00:00-05:00", endTime: "2026-07-18T06:00:00-05:00" }),
      ],
    });
    expect(result.text).not.toMatch(/Early this morning/); // overnight low dropped
    expect(result.text).toMatch(/Today,/);
    expect(result.text).toMatch(/Tonight,/);
    expect(result.text).toMatch(/Tomorrow night,/); // Friday = day after covered Thursday
    // The compose-day's names must not leak through.
    expect(result.text).not.toMatch(/Thursday,/);
    expect(result.text).not.toMatch(/Thursday night,/);
    expect(result.text).not.toMatch(/Friday,/); // "tomorrow", not the weekday name
  });

  it("mentions gusts and precip amounts ONCE each, on first occurrence", () => {
    const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
    const gusty = "Breezy, with gusts as high as 30 mph. New rainfall amounts between a quarter and half of an inch possible.";
    const result = composeScript({
      ...baseArgs,
      daypart: midday,
      periods: [
        period({ probabilityOfPrecipitation: 60, detailedForecast: `Showers likely. ${gusty}` }),
        period({ name: "Tonight", isDaytime: false, startTime: "2026-07-15T18:00:00-05:00", endTime: "2026-07-16T06:00:00-05:00", probabilityOfPrecipitation: 60, detailedForecast: `Showers likely. ${gusty}` }),
        period({ name: "Thursday", startTime: "2026-07-16T06:00:00-05:00", endTime: "2026-07-16T18:00:00-05:00", detailedForecast: `Sunny. ${gusty}` }),
      ],
    });
    expect(result.text.match(/gusting/g)?.length ?? 0).toBe(1);
    expect(result.text.match(/New rainfall/g)?.length ?? 0).toBe(1);
  });

  it("rotates intros by introIndex", () => {
    const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
    const args = { ...baseArgs, periods: [period({})], daypart: midday };
    const a = composeScript({ ...args, introIndex: 0 }).text.split("\n")[0];
    const b = composeScript({ ...args, introIndex: 1 }).text.split("\n")[0];
    expect(a).not.toBe(b);
  });

  it("picks ONE sign-off from the pool by rotation — variants never stack (v2)", () => {
    const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
    const signoffs = [
      "Sign-off variant A from WXYZ.",
      "Sign-off variant B from WXYZ.",
    ];
    const args = { ...baseArgs, periods: [period({})], daypart: midday, signoffs };
    const first = composeScript({ ...args, signoffIndex: 0 }).text;
    const second = composeScript({ ...args, signoffIndex: 1 }).text;
    expect(first).toContain("variant A");
    expect(first).not.toContain("variant B");
    expect(second).toContain("variant B");
    expect(second).not.toContain("variant A");
    // Rotation wraps around the pool length.
    expect(composeScript({ ...args, signoffIndex: 2 }).text).toContain("variant A");
  });

  it("opens with the block greeting when provided, plain intro otherwise", () => {
    const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
    const args = { ...baseArgs, periods: [period({})], daypart: midday };
    const withGreeting = composeScript({ ...args, greeting: "Good afternoon!" }).text;
    expect(withGreeting.startsWith("Good afternoon! ")).toBe(true);
    const without = composeScript(args).text;
    expect(without.startsWith("Good")).toBe(false);
  });

  it("appends the DST reminder to every script while enabled, wording by month", () => {
    const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
    const args = { ...baseArgs, periods: [period({})], dstReminder: true };
    const fall = composeScript({ ...args, daypart: midday }).text;
    expect(fall).toMatch(/clocks back/);
    const march = getDaypartForDate("midday", "2026-03-08");
    const spring = composeScript({ ...args, daypart: march, periods: [period({ startTime: "2026-03-08T06:00:00-06:00", endTime: "2026-03-08T18:00:00-06:00" })] }).text;
    expect(spring).toMatch(/clocks forward/);
  });

  it("falls back to built-in pools when the user empties them", () => {
    const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
    const r = composeScript({
      ...baseArgs, periods: [period({})], daypart: midday,
      intros: ["   "], signoffs: [],
    });
    expect(r.text).toMatch(/That's your forecast\./); // fallback intro + sign-off present
    expect(r.text.length).toBeGreaterThan(50);
  });

  describe("phrase variety (anti-repetition, user-reported)", () => {
    // Mirrors the user's evening sample: 5 periods, similar sky conditions.
    const varietyPeriods = (): NwsPeriod[] => [
      period({ name: "Tonight", isDaytime: false, temperature: 70, startTime: "2026-07-20T18:00:00-05:00", endTime: "2026-07-21T06:00:00-05:00", shortForecast: "Mostly Clear", detailedForecast: "Mostly clear, with a low around 70." }),
      period({ name: "Tuesday", temperature: 80, startTime: "2026-07-21T06:00:00-05:00", endTime: "2026-07-21T18:00:00-05:00", shortForecast: "Mostly Sunny", detailedForecast: "Mostly sunny, with a high near 80." }),
      period({ name: "Tuesday Night", isDaytime: false, temperature: 60, startTime: "2026-07-21T18:00:00-05:00", endTime: "2026-07-22T06:00:00-05:00", shortForecast: "Partly Cloudy", detailedForecast: "Partly cloudy, with a low around 60." }),
      period({ name: "Wednesday", temperature: 80, startTime: "2026-07-22T06:00:00-05:00", endTime: "2026-07-22T18:00:00-05:00", shortForecast: "Sunny", detailedForecast: "Sunny, with a high near 80." }),
      period({ name: "Wednesday Night", isDaytime: false, temperature: 60, startTime: "2026-07-22T18:00:00-05:00", endTime: "2026-07-23T06:00:00-05:00", shortForecast: "Mostly Clear", detailedForecast: "Mostly clear, with a low around 60." }),
    ];
    const evening = getDaypartForDate("evening", "2026-07-20");

    it("keeps 'skies' to at most one per script (user 2026-07-24: 'a lot of skies')", () => {
      // Across several rotation seeds, "skies" is a rare flourish, not the norm.
      for (let seed = 0; seed < 6; seed++) {
        const text = composeScript({ ...baseArgs, periods: varietyPeriods(), daypart: evening, introIndex: seed }).text;
        expect((text.match(/skies/g) ?? []).length).toBeLessThanOrEqual(1);
        expect((text.match(/\bunder\b/g) ?? []).length).toBeLessThanOrEqual(1);
      }
    });

    it("keeps every temperature and sky condition despite rephrasing", () => {
      const text = composeScript({ ...baseArgs, periods: varietyPeriods(), daypart: evening }).text;
      expect(text).toMatch(/70/);
      expect((text.match(/80/g) ?? []).length).toBe(2);
      expect((text.match(/60/g) ?? []).length).toBe(2);
      expect(text).toMatch(/mostly clear/i);
      expect(text).toMatch(/mostly sunny/i);
      expect(text).toMatch(/partly cloudy/i);
      expect(text).toMatch(/sunny/i);
    });

    it("is deterministic — same inputs, same script", () => {
      const a = composeScript({ ...baseArgs, periods: varietyPeriods(), daypart: evening }).text;
      const b = composeScript({ ...baseArgs, periods: varietyPeriods(), daypart: evening }).text;
      expect(a).toBe(b);
    });

    it("varies with the rotation seed so consecutive deliveries phrase differently", () => {
      const a = composeScript({ ...baseArgs, periods: varietyPeriods(), daypart: evening, introIndex: 0 }).text;
      const b = composeScript({ ...baseArgs, periods: varietyPeriods(), daypart: evening, introIndex: 1 }).text;
      // Different intro AND different period phrasing (compare bodies).
      expect(a.split("\n\n")[1]).not.toBe(b.split("\n\n")[1]);
    });

    it("swaps \"Today's\" for \"Tonight's\" in evening intros", () => {
      const text = composeScript({
        ...baseArgs,
        periods: varietyPeriods(),
        daypart: evening,
        intros: ["Today's forecast from WXYZ…"],
      }).text;
      expect(text).toMatch(/Tonight's forecast from WXYZ/);
      expect(text).not.toMatch(/Today's forecast/);
    });
  });

  describe("morning scripts drop the just-passed overnight low (user 2026-07-24)", () => {
    // A morning cut airs after the overnight low has essentially happened, so
    // it can't inform the listener's day. Lead with Today; the first low the
    // listener hears is the UPCOMING (Tonight) low, not the one that's passing.
    const morningPeriods = (): NwsPeriod[] => [
      period({ name: "Tonight", isDaytime: false, temperature: 65, startTime: "2026-07-16T18:00:00-05:00", endTime: "2026-07-17T06:00:00-05:00", shortForecast: "Partly Cloudy", detailedForecast: "Partly cloudy, with a low around 65." }),
      period({ name: "Friday", temperature: 85, startTime: "2026-07-17T06:00:00-05:00", endTime: "2026-07-17T18:00:00-05:00", shortForecast: "Mostly Sunny", detailedForecast: "Mostly sunny, with a high near 85." }),
      period({ name: "Friday Night", isDaytime: false, temperature: 66, startTime: "2026-07-17T18:00:00-05:00", endTime: "2026-07-18T06:00:00-05:00", shortForecast: "Partly Cloudy", detailedForecast: "Partly cloudy, with a low around 66." }),
      period({ name: "Saturday", temperature: 88, startTime: "2026-07-18T06:00:00-05:00", endTime: "2026-07-18T18:00:00-05:00", shortForecast: "Sunny", detailedForecast: "Sunny, with a high near 88." }),
      period({ name: "Saturday Night", isDaytime: false, temperature: 68, startTime: "2026-07-18T18:00:00-05:00", endTime: "2026-07-19T06:00:00-05:00", shortForecast: "Mostly Clear", detailedForecast: "Mostly clear, with a low around 68." }),
      period({ name: "Sunday", temperature: 90, startTime: "2026-07-19T06:00:00-05:00", endTime: "2026-07-19T18:00:00-05:00", shortForecast: "Sunny", detailedForecast: "Sunny, with a high near 90." }),
    ];
    const fridayMorning = getDaypartForDate("early", "2026-07-17");

    it("opens with Today, never the overnight 'Early this morning' low", () => {
      const result = composeScript({ ...baseArgs, daypart: fridayMorning, periods: morningPeriods() });
      const body = result.text.split("\n\n")[1];
      expect(body).not.toMatch(/Early this morning/);
      expect(body.startsWith("Today,")).toBe(true);
      expect(result.periodNames[0]).toBe("Friday"); // the covered daytime period
    });

    it("still surfaces the upcoming (Tonight) low, just not the passing one", () => {
      const result = composeScript({ ...baseArgs, daypart: fridayMorning, periods: morningPeriods() });
      expect(result.text).toMatch(/Tonight,/);
    });

    it("does not repeat the greeting's time-of-day word in the first period", () => {
      const result = composeScript({
        ...baseArgs, greeting: "Good morning!", daypart: fridayMorning, periods: morningPeriods(),
      });
      // "morning" appears once (the greeting) — no "Early this morning" echo.
      expect((result.text.match(/morning/gi) ?? []).length).toBe(1);
    });

    it("weekend morning cuts (sat-early) also drop the overnight low", () => {
      const satMorning = getDaypartForDate("sat-early", "2026-07-18");
      const periods = [
        period({ name: "Tonight", isDaytime: false, temperature: 66, startTime: "2026-07-17T18:00:00-05:00", endTime: "2026-07-18T06:00:00-05:00", shortForecast: "Clear", detailedForecast: "Clear, with a low around 66." }),
        period({ name: "Saturday", temperature: 88, startTime: "2026-07-18T06:00:00-05:00", endTime: "2026-07-18T18:00:00-05:00", shortForecast: "Sunny", detailedForecast: "Sunny, with a high near 88." }),
        period({ name: "Saturday Night", isDaytime: false, temperature: 68, startTime: "2026-07-18T18:00:00-05:00", endTime: "2026-07-19T06:00:00-05:00", shortForecast: "Clear", detailedForecast: "Clear, with a low around 68." }),
        period({ name: "Sunday", temperature: 90, startTime: "2026-07-19T06:00:00-05:00", endTime: "2026-07-19T18:00:00-05:00", shortForecast: "Sunny", detailedForecast: "Sunny, with a high near 90." }),
      ];
      const result = composeScript({ ...baseArgs, daypart: satMorning, periods });
      expect(result.text).not.toMatch(/Early this morning/);
      expect(result.periodNames[0]).toBe("Saturday");
    });

    it("midday scripts are unaffected — they already open with Today", () => {
      const midday = getDaypartForDate("midday", "2026-07-17");
      const result = composeScript({ ...baseArgs, daypart: midday, periods: morningPeriods().slice(1) });
      expect(result.periodNames[0]).toBe("Friday");
    });
  });

  it("returns an empty script when no periods are available (MINOR-3)", () => {
    // A sign-off-only script would look plausible on air; callers treat
    // empty text as "no script available".
    const midday = getDaypartForKey("midday", new Date(2026, 6, 15, 12));
    const r = composeScript({ ...baseArgs, periods: [], daypart: midday });
    expect(r.text).toBe("");
    expect(r.wordCount).toBe(0);
    expect(r.estimatedSeconds).toBe(0);
    expect(r.periodNames).toEqual([]);
  });
});
