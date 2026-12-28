import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  fetchForecast, fetchAlerts, getCachedForecast, __resetCacheForTests,
  resolveCountyForPoint, fetchCountyGeometry, resolveForecastUrl,
} from "../main/services/weather/nwsClient";

const validPayload = {
  properties: {
    periods: [
      {
        name: "Today", startTime: "2026-07-17T11:00:00-05:00", endTime: "2026-07-17T18:00:00-05:00",
        isDaytime: true, temperature: 97,
        probabilityOfPrecipitation: { unitCode: "wmoUnit:percent", value: 1 },
        windSpeed: "5 to 10 mph", windGust: null,
        shortForecast: "Sunny", detailedForecast: "Sunny, with a high near 97.",
      },
      {
        name: "Tonight", startTime: "2026-07-17T18:00:00-05:00", endTime: "2026-07-18T06:00:00-05:00",
        isDaytime: false, temperature: 71,
        probabilityOfPrecipitation: { value: 28 },
        windSpeed: "5 to 10 mph", windGust: "25 mph",
        shortForecast: "Chance Showers", detailedForecast: "A chance of showers.",
      },
    ],
  },
};

beforeEach(() => {
  __resetCacheForTests();
  // WHY unstubAllGlobals: restoreAllMocks does NOT undo vi.stubGlobal — a
  // fetch stub would otherwise leak into later test files.
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fetchForecast", () => {
  it("parses periods and normalizes probabilityOfPrecipitation to a number|null", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify(validPayload), { status: 200 })
    ));
    const fc = await fetchForecast("https://api.weather.gov/gridpoints/TOP/31,80/forecast", "test@example.org");
    expect(fc.periods).toHaveLength(2);
    expect(fc.periods[0].probabilityOfPrecipitation).toBe(1);
    expect(fc.periods[1].windGust).toBe("25 mph");
    expect(fc.fetchedAt).toBeTruthy();
  });

  it("sends the NWS-required User-Agent header", async () => {
    const mock = vi.fn().mockResolvedValue(new Response(JSON.stringify(validPayload), { status: 200 }));
    vi.stubGlobal("fetch", mock);
    await fetchForecast("https://example.test/forecast", "ops@example.org");
    const headers = mock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers["User-Agent"]).toContain("ops@example.org");
  });

  it("throws a descriptive error on HTTP failure and keeps the previous cache", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(validPayload), { status: 200 })));
    await fetchForecast("https://example.test/forecast", "a@b.c");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("upstream error", { status: 503 })));
    await expect(fetchForecast("https://example.test/forecast", "a@b.c")).rejects.toThrow(/503/);
    expect(getCachedForecast()?.periods).toHaveLength(2); // stale cache survives
  });

  it("throws a parse error when periods are missing/malformed", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ properties: {} }), { status: 200 })
    ));
    await expect(fetchForecast("https://example.test/forecast", "a@b.c")).rejects.toThrow(/periods/i);
  });
});

describe("fetchAlerts", () => {
  const alertsPayload = {
    features: [
      { properties: { event: "Heat Advisory", severity: "Moderate", ends: "2026-07-23T20:00:00-05:00" } },
      { properties: { event: "Excessive Heat Warning", severity: "Severe", ends: null, expires: "2026-07-23T19:00:00-05:00" } },
    ],
  };

  it("queries the point endpoint with the NWS User-Agent", async () => {
    const mock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ features: [] }), { status: 200 }));
    vi.stubGlobal("fetch", mock);
    await fetchAlerts(45.01, -93.31, "ops@example.org");
    expect(String(mock.mock.calls[0][0])).toContain("alerts/active?point=45.01,-93.31");
    const headers = mock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers["User-Agent"]).toContain("ops@example.org");
  });

  it("parses alerts, falls back ends→expires, and sorts most severe first", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify(alertsPayload), { status: 200 })
    ));
    const alerts = await fetchAlerts(45, -93, "a@b.c");
    expect(alerts).toHaveLength(2);
    expect(alerts[0].event).toBe("Excessive Heat Warning"); // Severe outranks Moderate
    expect(alerts[0].ends).toBe("2026-07-23T19:00:00-05:00"); // expires fallback
    expect(alerts[1].event).toBe("Heat Advisory");
  });

  it("returns an empty array when nothing is active", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ features: [] }), { status: 200 })
    ));
    expect(await fetchAlerts(45, -93, "a@b.c")).toEqual([]);
  });

  it("throws on HTTP failure so callers can surface a warning", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("down", { status: 503 })));
    await expect(fetchAlerts(45, -93, "a@b.c")).rejects.toThrow(/503/);
  });
});

describe("resolveCountyForPoint", () => {
  const zonePayload = {
    features: [{ properties: { id: "MNC013", name: "Blue Earth", state: "MN" } }],
  };

  it("returns the county zone covering the point", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify(zonePayload), { status: 200 })
    ));
    expect(await resolveCountyForPoint(44.16, -94.0, "a@b.c"))
      .toEqual({ zoneId: "MNC013", name: "Blue Earth", state: "MN" });
  });

  it("requests the county zone type for that point", async () => {
    const mock = vi.fn().mockResolvedValue(new Response(JSON.stringify(zonePayload), { status: 200 }));
    vi.stubGlobal("fetch", mock);
    await resolveCountyForPoint(44.16, -94.0, "a@b.c");
    expect(String(mock.mock.calls[0][0])).toContain("type=county");
    expect(String(mock.mock.calls[0][0])).toContain("point=44.16,-94");
  });

  // Not every point falls inside a C-zone (parts of American Samoa, offshore).
  it("throws a descriptive error when no zone covers the point", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ features: [] }), { status: 200 })
    ));
    await expect(resolveCountyForPoint(0, 0, "a@b.c")).rejects.toThrow(/no county zone/i);
  });

  it("falls back to the zone id when NWS omits a display name", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ features: [{ properties: { id: "MNC013" } }] }), { status: 200 })
    ));
    const c = await resolveCountyForPoint(44.16, -94.0, "a@b.c");
    expect(c.name).toBe("MNC013");
    expect(c.state).toBe("");
  });

  it("throws on HTTP failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("nope", { status: 500 })));
    await expect(resolveCountyForPoint(44.16, -94.0, "a@b.c")).rejects.toThrow(/500/);
  });
});

describe("fetchCountyGeometry", () => {
  const geom = {
    geometry: { type: "Polygon", coordinates: [[[-94.3, 44.1], [-94.3, 44.0], [-94.2, 44.0]]] },
  };

  it("returns the zone polygon", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(geom), { status: 200 })));
    expect((await fetchCountyGeometry("MNC013", "a@b.c")).type).toBe("Polygon");
  });

  // County borders do not move; refetching on every map open wastes ~23 KB
  // and a round-trip per county.
  it("caches by zone id and does not refetch", async () => {
    const mock = vi.fn().mockResolvedValue(new Response(JSON.stringify(geom), { status: 200 }));
    vi.stubGlobal("fetch", mock);
    await fetchCountyGeometry("MNC099", "a@b.c");
    await fetchCountyGeometry("MNC099", "a@b.c");
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("throws when the zone has no geometry", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ geometry: null }), { status: 200 })
    ));
    await expect(fetchCountyGeometry("MNC404", "a@b.c")).rejects.toThrow(/geometry/i);
  });
});

describe("fetchAlerts with counties", () => {
  const alertFor = (id: string, event: string, severity = "Severe") => ({
    features: [{ properties: { id, event, severity, ends: null } }],
  });

  // WHY a factory and not vi.fn().mockResolvedValue(response): a Response body
  // can only be read once, so reusing one instance across the per-county
  // requests makes calls 2..N throw "body already read" — which fetchAlerts
  // correctly treats as a county outage. That silently breaks multi-county
  // assertions (and makes some pass for the wrong reason). Mint a fresh one.
  const respondAlways = (payload: unknown) =>
    vi.fn().mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify(payload), { status: 200 }))
    );
  const counties = [
    { zoneId: "MNC013", name: "Blue Earth", state: "MN" },
    { zoneId: "MNC103", name: "Nicollet", state: "MN" },
    { zoneId: "MNC079", name: "Le Sueur", state: "MN" },
  ];

  it("issues one request per county", async () => {
    const mock = respondAlways({ features: [] });
    vi.stubGlobal("fetch", mock);
    await fetchAlerts(44.1, -94.0, "a@b.c", counties);
    expect(mock).toHaveBeenCalledTimes(3);
    const urls = mock.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes("zone=MNC013"))).toBe(true);
    expect(urls.some((u) => u.includes("zone=MNC103"))).toBe(true);
    expect(urls.some((u) => u.includes("zone=MNC079"))).toBe(true);
  });

  // The same warning returned by three county queries must occupy ONE of the
  // composer's two alert slots, not three.
  it("dedupes one alert across counties and records which ones it hit", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(alertFor("urn:x:1", "Flood Warning")), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(alertFor("urn:x:1", "Flood Warning")), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ features: [] }), { status: 200 })));
    const alerts = await fetchAlerts(44.1, -94.0, "a@b.c", counties);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].counties).toEqual(["Blue Earth", "Nicollet"]);
    expect(alerts[0].coversAll).toBe(false);
  });

  it("marks coversAll when every county reports the alert", async () => {
    vi.stubGlobal("fetch", respondAlways(alertFor("urn:x:9", "Heat Advisory")));
    const alerts = await fetchAlerts(44.1, -94.0, "a@b.c", counties);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].counties).toEqual(["Blue Earth", "Nicollet", "Le Sueur"]);
    expect(alerts[0].coversAll).toBe(true);
  });

  // Regression guard for every install that never opens the map.
  it("falls back to the point query when no counties are selected", async () => {
    const mock = respondAlways({ features: [] });
    vi.stubGlobal("fetch", mock);
    await fetchAlerts(44.1, -94.0, "a@b.c", []);
    expect(mock).toHaveBeenCalledTimes(1);
    expect(String(mock.mock.calls[0][0])).toContain("point=44.1,-94");
  });

  it("keeps most-severe-first ordering across counties", async () => {
    const two = {
      features: [
        { properties: { id: "b", event: "Frost Advisory", severity: "Minor", ends: null } },
        { properties: { id: "a", event: "Tornado Warning", severity: "Extreme", ends: null } },
      ],
    };
    vi.stubGlobal("fetch", respondAlways(two));
    const alerts = await fetchAlerts(44.1, -94.0, "a@b.c", counties);
    expect(alerts[0].event).toBe("Tornado Warning");
    expect(alerts).toHaveLength(2); // both merged across all three counties
  });

  // One county's outage must not blank the whole alert lead — a partial
  // picture beats none, and the forecast still has to air.
  it("tolerates a single county query failing", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(alertFor("urn:x:1", "Flood Warning")), { status: 200 }))
      .mockResolvedValueOnce(new Response("boom", { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ features: [] }), { status: 200 })));
    const alerts = await fetchAlerts(44.1, -94.0, "a@b.c", counties);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].counties).toEqual(["Blue Earth"]);
  });

  it("skips malformed features without an event name", async () => {
    vi.stubGlobal("fetch", respondAlways({ features: [{ properties: { id: "x" } }] }));
    expect(await fetchAlerts(44.1, -94.0, "a@b.c", counties)).toEqual([]);
  });
});

describe("resolveForecastUrl error messages", () => {
  it("explains the US-only footprint on 404", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 404 })));
    await expect(resolveForecastUrl(51.5, -0.12, "a@b.c"))
      .rejects.toThrow(/United States and its territories/i);
  });

  // American Samoa: /points answers 200 but carries no gridpoint forecast.
  it("explains a missing forecast grid on a 200 with no forecast URL", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ properties: {} }), { status: 200 })
    ));
    await expect(resolveForecastUrl(-14.27, -170.7, "a@b.c"))
      .rejects.toThrow(/no forecast grid/i);
  });

  it("still surfaces other HTTP failures with their status", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 503 })));
    await expect(resolveForecastUrl(44.1, -94.0, "a@b.c")).rejects.toThrow(/503/);
  });

  it("returns the forecast URL on success", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ properties: { forecast: "https://api.weather.gov/gridpoints/TOP/31,80/forecast" } }),
      { status: 200 }
    )));
    expect(await resolveForecastUrl(44.9, -93.2, "a@b.c"))
      .toBe("https://api.weather.gov/gridpoints/TOP/31,80/forecast");
  });
});
