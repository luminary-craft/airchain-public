/**
 * Tests for the "next check in …" countdown formatting.
 *
 * WHY: the Mission Control activity row rendered a raw mm:ss, so a profile on a
 * once-a-day cron read "next check in 1440:00" — technically correct and
 * useless at a glance. Anything past an hour needs real units.
 */
import { describe, it, expect } from "vitest";
import { formatCountdown, formatHeldNote } from "../shared/formatCountdown";

describe("formatCountdown", () => {
  it("shows seconds under a minute", () => {
    expect(formatCountdown(45)).toBe("45s");
    expect(formatCountdown(1)).toBe("1s");
  });

  it("shows minutes and seconds under an hour", () => {
    expect(formatCountdown(90)).toBe("1m 30s");
    expect(formatCountdown(42 * 60)).toBe("42m");
  });

  it("shows hours and minutes under a day", () => {
    expect(formatCountdown(3600)).toBe("1h");
    expect(formatCountdown(5 * 3600 + 12 * 60)).toBe("5h 12m");
  });

  it("shows days and hours under a week", () => {
    // The regression: a daily cron used to render as "1440:00".
    expect(formatCountdown(24 * 3600)).toBe("1d");
    expect(formatCountdown(2 * 86400 + 3 * 3600)).toBe("2d 3h");
  });

  it("shows weeks and days past seven days", () => {
    expect(formatCountdown(7 * 86400)).toBe("1w");
    expect(formatCountdown(9 * 86400)).toBe("1w 2d");
  });

  it("never shows more than two units", () => {
    // "1w 2d 3h 4m 5s" is not a glanceable status line.
    expect(formatCountdown(9 * 86400 + 3 * 3600 + 4 * 60 + 5)).toBe("1w 2d");
    expect(formatCountdown(2 * 86400 + 3 * 3600 + 4 * 60)).toBe("2d 3h");
  });

  it("omits a zero second unit rather than printing '5h 0m'", () => {
    expect(formatCountdown(5 * 3600)).toBe("5h");
    expect(formatCountdown(3 * 86400)).toBe("3d");
  });

  it("treats zero and negatives as due now", () => {
    // A cron that has just fired must not render as "-3s".
    expect(formatCountdown(0)).toBe("now");
    expect(formatCountdown(-30)).toBe("now");
  });

  it("rounds fractional seconds rather than exposing them", () => {
    expect(formatCountdown(59.6)).toBe("1m");
    expect(formatCountdown(0.4)).toBe("now");
  });
});

describe("formatHeldNote", () => {
  // WHY: the engine pane looked for a status the database never stores, so it
  // never mentioned files a show was holding for release.
  const now = Date.UTC(2026, 10, 19, 12, 0, 0);

  it("says how many files are held and when the next one goes", () => {
    expect(formatHeldNote(2, now + (5 * 60 + 12) * 60 * 1000, now)).toBe("2 held, next release in 5h 12m");
  });

  it("returns nothing when no files are held", () => {
    // The caller appends the note to a status line; "" must add nothing.
    expect(formatHeldNote(0, now + 1000, now)).toBe("");
    expect(formatHeldNote(Number.NaN, now + 1000, now)).toBe("");
  });

  it("says a release is due when its time has passed", () => {
    // The scheduler works on a timer, so a just-passed time is normal.
    expect(formatHeldNote(1, now - 30_000, now)).toBe("1 held, release due now");
  });

  it("still reports the count when the release time is unusable", () => {
    expect(formatHeldNote(3, null, now)).toBe("3 held");
    expect(formatHeldNote(3, Number.NaN, now)).toBe("3 held");
  });
});
