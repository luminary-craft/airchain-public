/**
 * Tests for schedule utility functions.
 *
 * These helpers centralize daySchedule lookups so consumers don't
 * need to handle string-key coercion or fallback logic individually.
 */
import { describe, it, expect } from "vitest";
import {
  getScheduledDays,
  getDayEntry,
  getEarliestAirtime,
  calculateQueueReleaseDate,
  findBlockStart,
  findBlockEnd,
  getFileDateShiftDays,
  shiftIsoDate,
} from "../shared/scheduleUtils";
import type { DayScheduleEntry } from "../shared/types";

const weekendSchedule: Record<string, DayScheduleEntry> = {
  "6": { airtime: "08:00" },
  "0": { airtime: "10:00", releaseTime: "06:00" },
};

const weekdaySchedule: Record<string, DayScheduleEntry> = {
  "1": { airtime: "08:00" },
  "2": { airtime: "08:00" },
  "3": { airtime: "08:00" },
  "4": { airtime: "08:00" },
  "5": { airtime: "08:00" },
};

describe("scheduleUtils", () => {
  describe("getScheduledDays", () => {
    it("returns numeric day-of-week values from string keys", () => {
      // V8 sorts integer-like keys numerically, so "0" comes before "6"
      expect(getScheduledDays(weekendSchedule)).toEqual([0, 6]);
    });

    it("returns empty array for empty schedule", () => {
      expect(getScheduledDays({})).toEqual([]);
    });
  });

  describe("getDayEntry", () => {
    it("looks up by numeric day-of-week", () => {
      expect(getDayEntry(weekendSchedule, 6)).toEqual({ airtime: "08:00" });
    });

    it("returns undefined for unscheduled day", () => {
      expect(getDayEntry(weekendSchedule, 1)).toBeUndefined();
    });
  });

  describe("getEarliestAirtime", () => {
    it("returns earliest airtime across all scheduled days", () => {
      expect(getEarliestAirtime(weekendSchedule)).toBe("08:00");
    });

    it("returns undefined for empty schedule", () => {
      expect(getEarliestAirtime({})).toBeUndefined();
    });
  });

  describe("calculateQueueReleaseDate", () => {
    it("weekend show (Sat+Sun): releases midnight after previous Sunday", () => {
      // File for April 11 = Saturday. Previous scheduled day = Sunday April 5.
      // Release = midnight April 6 (Monday).
      const airdate = new Date(2026, 3, 11); // April 11 = Saturday
      const result = calculateQueueReleaseDate(airdate, weekendSchedule);
      expect(result.getFullYear()).toBe(2026);
      expect(result.getMonth()).toBe(3);
      expect(result.getDate()).toBe(6);     // Monday April 6
      expect(result.getHours()).toBe(0);
    });

    it("daily show (Mon-Fri): Wednesday file releases midnight Wednesday", () => {
      // File for April 8 = Wednesday. Previous scheduled day = Tuesday April 7.
      // Release = midnight April 8.
      const airdate = new Date(2026, 3, 8); // April 8 = Wednesday
      const result = calculateQueueReleaseDate(airdate, weekdaySchedule);
      expect(result.getDate()).toBe(8);     // Wednesday (same day)
      expect(result.getHours()).toBe(0);
    });

    it("daily show (Mon-Fri): Monday file releases midnight Saturday", () => {
      // File for April 6 = Monday. Previous scheduled day = Friday April 3.
      // Release = midnight April 4 (Saturday).
      const airdate = new Date(2026, 3, 6); // April 6 = Monday
      const result = calculateQueueReleaseDate(airdate, weekdaySchedule);
      expect(result.getDate()).toBe(4);     // Saturday April 4
      expect(result.getHours()).toBe(0);
    });

    // Regression: the Nightwatch case. The supplier dates the file for Sunday
    // (NightwatchSunday_080926.wav) but the station airs it Saturday 22:30, so
    // the profile's only scheduled day is Saturday. The file's parsed airdate
    // therefore lands one day AFTER the airing it serves.
    //
    // With frequency "daily" the backward scan starts at Sunday, immediately
    // finds Saturday, and mistakes the file's OWN airing for the previous
    // episode — releasing at Sunday midnight, 90 minutes after the show it was
    // meant to feed. "weekly" collapses the Sat+Sun span to its block start
    // first, so the scan reaches the genuinely previous Saturday.
    const saturdayNightOnly: Record<string, DayScheduleEntry> = {
      "6": { airtime: "22:30" },
    };

    it("Sunday-dated file on a Saturday-night show releases AFTER air when frequency is daily", () => {
      // Aug 9 2026 = Sunday; the airing it feeds is Saturday Aug 8 at 22:30.
      const airdate = new Date(2026, 7, 9);
      const result = calculateQueueReleaseDate(airdate, saturdayNightOnly, "daily");
      // Sunday Aug 9 00:00 — after the Saturday 22:30 broadcast. The bug.
      expect(result.getMonth()).toBe(7);
      expect(result.getDate()).toBe(9);
      expect(result.getHours()).toBe(0);
      expect(result.getTime()).toBeGreaterThan(new Date(2026, 7, 8, 22, 30).getTime());
    });

    it("...and BEFORE air when frequency is weekly", () => {
      const airdate = new Date(2026, 7, 9);
      const result = calculateQueueReleaseDate(airdate, saturdayNightOnly, "weekly");
      // Block start = Sat Aug 8; previous scheduled day = Sat Aug 1;
      // release = midnight Sun Aug 2 — a full week before the airing.
      expect(result.getMonth()).toBe(7);
      expect(result.getDate()).toBe(2);
      expect(result.getHours()).toBe(0);
      expect(result.getTime()).toBeLessThan(new Date(2026, 7, 8, 22, 30).getTime());
    });

    it("single-day show (Monday only): releases after previous Monday", () => {
      const mondayOnly: Record<string, DayScheduleEntry> = {
        "1": { airtime: "08:00" },
      };
      // File for April 13 = Monday. Previous scheduled day = Monday April 6.
      // Release = midnight April 7 (Tuesday).
      const airdate = new Date(2026, 3, 13); // April 13 = Monday
      const result = calculateQueueReleaseDate(airdate, mondayOnly);
      expect(result.getDate()).toBe(7);     // Tuesday April 7
      expect(result.getHours()).toBe(0);
    });

    it("no previous scheduled day: releases at midnight of airdate", () => {
      // Only Wednesday is scheduled, file for April 8 = Wednesday.
      // Scanning backward finds no scheduled day within 7 days (only Wed is scheduled,
      // and previous Wed is exactly 7 days back — outside the scan window).
      const wedOnly: Record<string, DayScheduleEntry> = {
        "3": { airtime: "08:00" },
      };
      const airdate = new Date(2026, 3, 8);
      const result = calculateQueueReleaseDate(airdate, wedOnly);
      // Previous Wednesday is April 1 = 7 days back, found at offset 7
      expect(result.getDate()).toBe(2);     // Thursday April 2
      expect(result.getHours()).toBe(0);
    });
  });

  // ── Block-aware queue release (frequency="weekly") ─────────────────────────
  describe("calculateQueueReleaseDate (weekly frequency)", () => {
    it("Sunday airdate in Sat+Sun show: releases Monday after PREVIOUS Sunday", () => {
      // WHY: Without block awareness, backward scan from Sunday finds Saturday
      // (same block, offset=1) → releases Sunday midnight. That's DURING the
      // block, not before it. Block-aware scan starts from Saturday (block start)
      // and finds the previous Sunday April 5 → release Monday April 6.
      const airdate = new Date(2026, 3, 12); // April 12 = Sunday
      const result = calculateQueueReleaseDate(airdate, weekendSchedule, "weekly");
      expect(result.getFullYear()).toBe(2026);
      expect(result.getMonth()).toBe(3);
      expect(result.getDate()).toBe(6);     // Monday April 6
      expect(result.getHours()).toBe(0);
    });

    it("Saturday airdate in Sat+Sun show: same result as Sunday (Monday release)", () => {
      // Regardless of which day the filename encodes, the release date is the same.
      const airdate = new Date(2026, 3, 11); // April 11 = Saturday
      const result = calculateQueueReleaseDate(airdate, weekendSchedule, "weekly");
      expect(result.getDate()).toBe(6);     // Monday April 6
      expect(result.getHours()).toBe(0);
    });

    it("daily frequency: Wednesday file still releases midnight Wednesday", () => {
      // Verify that daily shows are NOT affected by block awareness.
      const airdate = new Date(2026, 3, 8); // April 8 = Wednesday
      const result = calculateQueueReleaseDate(airdate, weekdaySchedule, "daily");
      expect(result.getDate()).toBe(8);     // Wednesday
      expect(result.getHours()).toBe(0);
    });

    it("no frequency (default): behaves like daily", () => {
      const airdate = new Date(2026, 3, 8);
      const result = calculateQueueReleaseDate(airdate, weekdaySchedule);
      expect(result.getDate()).toBe(8);     // Wednesday
      expect(result.getHours()).toBe(0);
    });
  });

  // ── Block boundary helpers ─────────────────────────────────────────────────
  describe("findBlockStart / findBlockEnd", () => {
    it("Sat+Sun block: Sunday → block starts Saturday", () => {
      const sunday = new Date(2026, 3, 12); // April 12 = Sunday
      const start = findBlockStart(sunday, weekendSchedule);
      expect(start.getDate()).toBe(11);     // Saturday April 11
    });

    it("Sat+Sun block: Saturday → block starts Saturday (unchanged)", () => {
      const saturday = new Date(2026, 3, 11);
      const start = findBlockStart(saturday, weekendSchedule);
      expect(start.getDate()).toBe(11);     // Saturday (already the start)
    });

    it("Sat+Sun block: Saturday → block ends Sunday", () => {
      const saturday = new Date(2026, 3, 11);
      const end = findBlockEnd(saturday, weekendSchedule);
      expect(end.getDate()).toBe(12);       // Sunday April 12
    });

    it("Sat+Sun block: Sunday → block ends Sunday (unchanged)", () => {
      const sunday = new Date(2026, 3, 12);
      const end = findBlockEnd(sunday, weekendSchedule);
      expect(end.getDate()).toBe(12);       // Sunday (already the end)
    });

    it("Mon-Fri block: Wednesday → block starts Monday", () => {
      const wednesday = new Date(2026, 3, 8);
      const start = findBlockStart(wednesday, weekdaySchedule);
      expect(start.getDate()).toBe(6);      // Monday April 6
    });

    it("Mon-Fri block: Wednesday → block ends Friday", () => {
      const wednesday = new Date(2026, 3, 8);
      const end = findBlockEnd(wednesday, weekdaySchedule);
      expect(end.getDate()).toBe(10);       // Friday April 10
    });

    it("single day: Monday-only → block is just Monday", () => {
      const mondayOnly: Record<string, DayScheduleEntry> = {
        "1": { airtime: "08:00" },
      };
      const monday = new Date(2026, 3, 6);
      expect(findBlockStart(monday, mondayOnly).getDate()).toBe(6);
      expect(findBlockEnd(monday, mondayOnly).getDate()).toBe(6);
    });
  });
});

// ── applyTemplate date arithmetic ─────────────────────────────────────────────
import { applyTemplate } from "../main/engine/fileTokenUtils";

describe("applyTemplate date arithmetic", () => {
  const tokens = { year: "2026", month: "04", day: "11", showName: "Test" };

  it("{day+3} adds 3 days", () => {
    expect(applyTemplate("{year}-{month}-{day+3}", tokens)).toBe("2026-04-14");
  });

  it("{day-1} subtracts 1 day", () => {
    expect(applyTemplate("{year}-{month}-{day-1}", tokens)).toBe("2026-04-10");
  });

  it("{day+20} rolls into next month", () => {
    // April 11 + 20 = May 1
    expect(applyTemplate("{year}-{month}-{day+20}", tokens)).toBe("2026-05-01");
  });

  it("{month+1} adds 1 month", () => {
    expect(applyTemplate("{year}-{month+1}-{day}", tokens)).toBe("2026-05-11");
  });

  it("{year+1} adds 1 year", () => {
    expect(applyTemplate("{year+1}/{month}/{day}", tokens)).toBe("2027/04/11");
  });

  it("plain tokens still work alongside arithmetic", () => {
    expect(applyTemplate("{showName}_{year}{month}{day}", tokens)).toBe("Test_20260411");
  });

  it("{day-11} rolls into previous month (April 11 - 11 = March 31)", () => {
    expect(applyTemplate("{year}-{month}-{day-11}", tokens)).toBe("2026-03-31");
  });
});

describe("file-date shift helpers", () => {
  // WHY: some suppliers date a file a day off from when the station airs it.
  // The setting comes from saved JSON, so it must be read defensively.

  it("reads a whole-number shift", () => {
    expect(getFileDateShiftDays({ fileDateShiftDays: -1 })).toBe(-1);
    expect(getFileDateShiftDays({ fileDateShiftDays: 1 })).toBe(1);
  });

  it("treats a missing schedule or setting as no shift", () => {
    expect(getFileDateShiftDays(undefined)).toBe(0);
    expect(getFileDateShiftDays(null)).toBe(0);
    expect(getFileDateShiftDays({})).toBe(0);
  });

  it("treats anything that is not a small whole number as no shift", () => {
    // A week or more would point at a different episode entirely.
    for (const bad of ["1", 0.5, Number.NaN, 7, -7, Infinity, null, {}]) {
      expect(getFileDateShiftDays({ fileDateShiftDays: bad })).toBe(0);
    }
  });

  it("moves a date by whole days across month and year ends", () => {
    expect(shiftIsoDate("2026-11-22", -1)).toBe("2026-11-21");
    expect(shiftIsoDate("2026-11-01", -1)).toBe("2026-10-31");
    expect(shiftIsoDate("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("does not slip a day across a daylight-saving change", () => {
    // US clocks changed on 2026-03-08 and 2026-11-01.
    expect(shiftIsoDate("2026-03-08", 1)).toBe("2026-03-09");
    expect(shiftIsoDate("2026-11-02", -1)).toBe("2026-11-01");
  });

  it("leaves the date alone for a zero shift and drops any time part", () => {
    expect(shiftIsoDate("2026-11-22", 0)).toBe("2026-11-22");
    expect(shiftIsoDate("2026-11-22T05:00:00.000Z", 0)).toBe("2026-11-22");
  });

  it("returns an unparseable date unchanged instead of throwing", () => {
    expect(shiftIsoDate("not-a-date", 1)).toBe("not-a-date");
  });
});
