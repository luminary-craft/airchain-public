import { describe, it, expect } from "vitest";
import { toggleCounty, statesOf } from "../renderer/components/weather/countySelection";
import type { AlertCounty } from "../shared/weatherTypes";

const be: AlertCounty = { zoneId: "MNC013", name: "Blue Earth", state: "MN" };
const ni: AlertCounty = { zoneId: "MNC103", name: "Nicollet", state: "MN" };
const ks: AlertCounty = { zoneId: "IAC109", name: "Kossuth", state: "IA" };

describe("toggleCounty", () => {
  it("adds a county that is not selected", () => {
    expect(toggleCounty([be], ni)).toEqual([be, ni]);
  });

  it("removes a county that is already selected", () => {
    expect(toggleCounty([be, ni], be)).toEqual([ni]);
  });

  // NWS display names vary ("Blue Earth" vs "Blue Earth County"); only the
  // zone id is stable, so it alone drives equality.
  it("matches on zoneId, not name", () => {
    expect(toggleCounty([be], { ...be, name: "Blue Earth County" })).toEqual([]);
  });

  it("preserves selection order when adding", () => {
    expect(toggleCounty(toggleCounty([], be), ni)).toEqual([be, ni]);
  });

  it("does not mutate the input array", () => {
    const original = [be];
    toggleCounty(original, ni);
    expect(original).toEqual([be]);
  });
});

describe("statesOf", () => {
  it("collects unique state codes", () => {
    expect(statesOf([be, ni])).toEqual(["MN"]);
  });

  it("keeps distinct states in first-seen order", () => {
    expect(statesOf([be, ks])).toEqual(["MN", "IA"]);
  });

  it("returns empty for no selection", () => {
    expect(statesOf([])).toEqual([]);
  });

  it("skips counties with a missing state code", () => {
    expect(statesOf([be, { zoneId: "XXC001", name: "Odd", state: "" }])).toEqual(["MN"]);
  });
});
