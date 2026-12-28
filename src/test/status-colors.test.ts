/**
 * Tests for the state-to-lamp mapping (theme/statusColors.ts).
 *
 * This mapping is what makes "colour means state, and nothing else" true:
 * every screen asks it how a state should look. The tests pin the meaning of
 * each colour, and that no state is ever shown without a word.
 */
import { describe, it, expect } from "vitest";
import {
  WORKFLOW_COLORS,
  lampForDelivery,
  lampForActivity,
  lampColor,
  getProfileStateColor,
  getPipelineStateColor,
  getActivityLevelColor,
  getScheduleStatusColor,
  getCategorySwatch,
} from "../renderer/theme/statusColors";
import { consoleDarkTheme, consoleLightTheme } from "../renderer/theme/themes";

const dark = consoleDarkTheme.colors;
const light = consoleLightTheme.colors;

describe("lampForDelivery", () => {
  it("green means it went to air", () => {
    for (const s of ["released", "confirmed", "delivered"]) {
      expect(lampForDelivery(s).lamp).toBe("green");
    }
  });

  it("blue means held, under every name the app uses for it", () => {
    // The database says `pending`, the calendar `scheduled`, the Today card
    // `held`. Missing one of these is how held files once read "Awaiting".
    for (const s of ["pending", "scheduled", "held"]) {
      expect(lampForDelivery(s)).toEqual({ lamp: "blue", word: "Held" });
    }
  });

  it("held is never amber", () => {
    // Amber for held was read by operators as "programs not in yet".
    expect(lampForDelivery("held").lamp).not.toBe("amber");
  });

  it("amber means the operator should look", () => {
    expect(lampForDelivery("awaiting_verification")).toEqual({ lamp: "amber", word: "Needs you" });
    expect(lampForDelivery("manual_pending")).toEqual({ lamp: "amber", word: "Needs you" });
    expect(lampForDelivery("missing")).toEqual({ lamp: "amber", word: "Not in yet" });
  });

  it("a missing file turns red once its day has passed", () => {
    expect(lampForDelivery("missing", { pastDay: true })).toEqual({ lamp: "red", word: "Missed" });
  });

  it("a missing file on a day still ahead is unlit: that is just normal", () => {
    // Files arrive about a day before they air. Amber here made the week
    // strip a wall of amber and taught the eye to ignore it.
    expect(lampForDelivery("missing", { futureDay: true })).toEqual({ lamp: "off", word: "Not in yet" });
    // A past day always wins: a miss is a miss.
    expect(lampForDelivery("missing", { pastDay: true, futureDay: true }).lamp).toBe("red");
  });

  it("red means failed", () => {
    expect(lampForDelivery("error").lamp).toBe("red");
    expect(lampForDelivery("failed").lamp).toBe("red");
  });

  it("in-pipeline states are unlit: nothing to report yet", () => {
    for (const s of ["awaiting", "downloaded", "processed", "cancelled"]) {
      expect(lampForDelivery(s).lamp).toBe("off");
    }
  });

  it("shows an unknown state unlit under its own name instead of hiding it", () => {
    expect(lampForDelivery("quarantined")).toEqual({ lamp: "off", word: "Quarantined" });
    expect(lampForDelivery(null)).toEqual({ lamp: "off", word: "Unknown" });
    expect(lampForDelivery(undefined).word).toBe("Unknown");
  });
});

describe("lampForActivity", () => {
  const ALL_STATES = [
    "watching", "polling-idle", "polling-now", "downloading", "processing",
    "held", "released", "error", "paused", "idle",
  ];

  it("gives every engine state a word", () => {
    for (const s of ALL_STATES) {
      expect(lampForActivity(s).word.length, s).toBeGreaterThan(0);
    }
  });

  it("busy is white, never green: green only ever means it went to air", () => {
    for (const s of ["downloading", "processing", "polling-now"]) {
      expect(lampForActivity(s).lamp).toBe("white");
    }
  });

  it("quiet states are unlit", () => {
    for (const s of ["watching", "polling-idle", "idle"]) {
      expect(lampForActivity(s).lamp).toBe("off");
    }
  });

  it("paused wants a look (amber), and is not an error", () => {
    expect(lampForActivity("paused")).toEqual({ lamp: "amber", word: "Paused" });
  });

  it("delivery states seen through the engine match the delivery mapping", () => {
    for (const s of ["held", "released", "error"]) {
      expect(lampForActivity(s)).toEqual(lampForDelivery(s));
    }
  });
});

describe("lampColor", () => {
  it("takes each lamp from the active theme, so both modes follow", () => {
    for (const colors of [dark, light]) {
      expect(lampColor("green", colors)).toBe(colors.semantic.success);
      expect(lampColor("blue", colors)).toBe(colors.semantic.info);
      expect(lampColor("amber", colors)).toBe(colors.semantic.warning);
      expect(lampColor("red", colors)).toBe(colors.semantic.error);
      expect(lampColor("white", colors)).toBe(colors.ink.darkest);
      expect(lampColor("off", colors)).toBe(colors.ink.light);
    }
  });
});

describe("earlier helpers still answer from the one mapping", () => {
  it("profile and pipeline colours follow the lamps", () => {
    expect(getProfileStateColor("released", dark)).toBe(dark.semantic.success);
    expect(getProfileStateColor("held", dark)).toBe(dark.semantic.info);
    expect(getProfileStateColor("paused", dark)).toBe(dark.semantic.warning);
    expect(getProfileStateColor("downloading", dark)).toBe(dark.ink.darkest);
    expect(getPipelineStateColor("held", light)).toBe(light.semantic.info);
    expect(getPipelineStateColor("awaiting", light)).toBe(light.ink.light);
  });

  it("week-strip dots: released green, held blue, error red", () => {
    expect(getScheduleStatusColor("released", dark)).toBe(dark.semantic.success);
    expect(getScheduleStatusColor("scheduled", dark)).toBe(dark.semantic.info);
    expect(getScheduleStatusColor("error", dark)).toBe(dark.semantic.error);
  });

  it("activity log levels: warn and error coloured, info plain ink", () => {
    expect(getActivityLevelColor("warn", dark)).toBe(dark.semantic.warning);
    expect(getActivityLevelColor("error", dark)).toBe(dark.semantic.error);
    expect(getActivityLevelColor("info", dark)).toBe(dark.ink.medium);
  });

  it("program and promo no longer get a hue of their own", () => {
    // A hue for "kind of file" would mean colour no longer means state.
    expect(getCategorySwatch("program", dark)).toBe(getCategorySwatch("promo", dark));
    expect(getCategorySwatch("program", dark)).toBe(dark.ink.medium);
  });

  it("the retired workflow hues are 6-digit hex so an alpha suffix stays valid", () => {
    for (const hex of Object.values(WORKFLOW_COLORS)) {
      expect(hex).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });
});
