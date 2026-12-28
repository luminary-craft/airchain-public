import { describe, it, expect } from "vitest";
import { defaultAreaNounFor, formatAreaList } from "../shared/weatherAreaNames";

describe("defaultAreaNounFor", () => {
  it("returns 'counties' for ordinary states", () => {
    expect(defaultAreaNounFor(["MN"])).toBe("counties");
    expect(defaultAreaNounFor(["NV"])).toBe("counties");
  });

  it("returns 'parishes' for Louisiana", () => {
    expect(defaultAreaNounFor(["LA"])).toBe("parishes");
  });

  it("returns 'boroughs' for Alaska", () => {
    expect(defaultAreaNounFor(["AK"])).toBe("boroughs");
  });

  // WHY empty: NWS C-zone names in these areas are municipios, districts, and
  // island phrases — "San Juan county" and "Guam county" are both wrong on air,
  // and Hawaii's zone reads "Oahu in Honolulu".
  it("returns empty for territories and Hawaii", () => {
    for (const s of ["PR", "GU", "VI", "AS", "MP", "HI"]) {
      expect(defaultAreaNounFor([s])).toBe("");
    }
  });

  // WHY empty: a station straddling the LA/MS line has no single correct noun,
  // and no noun is safer than a wrong one — a bare list always reads.
  it("returns empty when coverage spans multiple states", () => {
    expect(defaultAreaNounFor(["LA", "MS"])).toBe("");
    expect(defaultAreaNounFor(["MN", "IA"])).toBe("");
  });

  it("returns empty for no selection", () => {
    expect(defaultAreaNounFor([])).toBe("");
  });

  it("ignores duplicate states from multiple counties in one state", () => {
    expect(defaultAreaNounFor(["MN", "MN", "MN"])).toBe("counties");
  });

  it("is case-insensitive on the state code", () => {
    expect(defaultAreaNounFor(["la"])).toBe("parishes");
  });
});

describe("formatAreaList", () => {
  it("renders one name with a capitalized singular noun", () => {
    expect(formatAreaList(["Blue Earth"], "counties")).toBe("Blue Earth County");
    expect(formatAreaList(["East Baton Rouge"], "parishes")).toBe("East Baton Rouge Parish");
    expect(formatAreaList(["Anchorage"], "boroughs")).toBe("Anchorage Borough");
  });

  it("renders two names with a lowercase plural noun", () => {
    expect(formatAreaList(["Blue Earth", "Nicollet"], "counties")).toBe(
      "Blue Earth and Nicollet counties"
    );
  });

  // WHY no Oxford comma: it is a written convention with no spoken equivalent,
  // and an announcer reads this aloud.
  it("renders three or more names with commas and a final 'and'", () => {
    expect(formatAreaList(["Brown", "Watonwan", "Le Sueur"], "counties")).toBe(
      "Brown, Watonwan and Le Sueur counties"
    );
  });

  it("renders a bare list when the noun is empty", () => {
    expect(formatAreaList(["San Juan"], "")).toBe("San Juan");
    expect(formatAreaList(["San Juan", "Bayamón"], "")).toBe("San Juan and Bayamón");
  });

  it("returns empty string for no names", () => {
    expect(formatAreaList([], "counties")).toBe("");
  });

  it("drops blank entries rather than emitting a dangling 'and'", () => {
    expect(formatAreaList(["Brown", "  ", ""], "counties")).toBe("Brown County");
  });

  it("trails an unrecognized custom noun unchanged rather than mangling it", () => {
    // The user can type anything; better plain than a bad singularization.
    expect(formatAreaList(["Tutuila"], "districts")).toBe("Tutuila District");
    expect(formatAreaList(["Tutuila"], "zzz")).toBe("Tutuila zzz");
  });
});
