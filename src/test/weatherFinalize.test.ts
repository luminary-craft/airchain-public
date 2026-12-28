import { describe, it, expect, vi } from "vitest";
import { finalizeWeather, type FinalizeDeps } from "../main/services/weather/finalize";
import { getDaypartForKey } from "../shared/weatherDayparts";
import type { WeatherFinalizeRequest } from "../shared/weatherTypes";

const daypart = getDaypartForKey("midday", new Date(2026, 6, 15, 12));

const request = (): WeatherFinalizeRequest => ({
  takePath: "/tmp/take.webm",
  script: "Here's the forecast…",
  daypart,
  metadata: {
    title: "WXYZ Weather 07/15 Midday", artist: "WXYZ", cutId: "WX01", category: "WX",
    startDate: "2026-07-15", startTime: "10:00:00", endDate: "2026-07-15", endTime: "16:59:59",
  },
});

/** All-success deps; individual tests override one seam to fail. */
const deps = (over: Partial<FinalizeDeps> = {}): FinalizeDeps => ({
  processFile: vi.fn().mockResolvedValue({ success: true, durationSeconds: 27.4 }),
  injectMetadata: vi.fn(),
  fileExists: vi.fn().mockReturnValue(true),
  copyToDestination: vi.fn(),
  insertDelivery: vi.fn(),
  removeTemp: vi.fn(),
  tempPathFor: (kind) => `/tmp/${kind}.wav`,
  joinPath: (a, b) => `${a}/${b}`,
  settings: {
    destinationPath: "X:/automation",
    filenameTemplate: "WX_{YYYYMMDD}_{daypart}.wav",
  },
  ...over,
});

describe("finalizeWeather", () => {
  it("runs process → tag → deliver → log and returns the delivered path", async () => {
    const d = deps();
    const res = await finalizeWeather(request(), d);
    expect(res.success).toBe(true);
    expect(res.data?.deliveredPath).toContain("WX_20260715_midday.wav");
    expect(res.data?.loggedOk).toBe(true);
    // CART start/expiry from the request must reach injectMetadata verbatim.
    const cartArg = (d.injectMetadata as any).mock.calls[0][3];
    expect(cartArg.endTime).toBe("16:59:59");
    expect(d.insertDelivery).toHaveBeenCalledOnce();
  });

  it("expands the {DOTW} filename token to the covered date's weekday", async () => {
    // 2026-07-15 is a Wednesday. The token uses the COVERED date, so a
    // Friday pre-record for Saturday names the file Saturday.
    const d = deps({
      settings: { destinationPath: "X:/automation", filenameTemplate: "WX_{DOTW}_{daypart}.wav" },
    });
    const res = await finalizeWeather(request(), d);
    expect(res.data?.deliveredPath).toContain("WX_Wednesday_midday.wav");
  });

  it("fails without a destination configured", async () => {
    const res = await finalizeWeather(request(), deps({ settings: { destinationPath: "", filenameTemplate: "x" } }));
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/delivery folder/i);
  });

  it("surfaces processing failure and never copies", async () => {
    const d = deps({ processFile: vi.fn().mockResolvedValue({ success: false, error: "boom", durationSeconds: 0 }) });
    const res = await finalizeWeather(request(), d);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/boom/);
    expect(d.copyToDestination).not.toHaveBeenCalled();
  });

  it("keeps the tagged file and reports a retryable error when copy fails", async () => {
    const d = deps({ copyToDestination: vi.fn(() => { throw new Error("share offline"); }) });
    const res = await finalizeWeather(request(), d);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/share offline/);
    expect(d.removeTemp).not.toHaveBeenCalled(); // nothing deleted on failure
  });

  it("returns success with loggedOk:false when only the DB insert fails", async () => {
    const d = deps({ insertDelivery: vi.fn(() => { throw new Error("db locked"); }) });
    const res = await finalizeWeather(request(), d);
    expect(res.success).toBe(true);
    expect(res.data?.loggedOk).toBe(false);
  });
});
