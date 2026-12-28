/**
 * Daypart windows: early 00:00–09:59, midday 10:00–16:59, evening 17:00–23:59.
 * v2: blocks are date-first (any date in the forecast horizon can be
 * pre-recorded); weekends use their own reduced key sets natively.
 * CART end times use the window's true last second (16:59:59, not 16:59:00).
 */
import { describe, it, expect } from "vitest";
import {
  getCurrentDaypart,
  getDaypartForKey,
  getDaypartForDate,
  blocksForDate,
  daypartsForDate,
  listUpcomingDays,
  greetingKeyFor,
} from "../shared/weatherDayparts";

// Wed 2026-07-15; Fri 2026-07-17; Sat 2026-07-18; Sun 2026-07-19.
const wed = (h: number, m = 0) => new Date(2026, 6, 15, h, m, 0);
const fri = (h: number) => new Date(2026, 6, 17, h, 0, 0);
const sat = (h: number) => new Date(2026, 6, 18, h, 0, 0);
const sun = (h: number) => new Date(2026, 6, 19, h, 0, 0);

describe("getCurrentDaypart (weekdays)", () => {
  it("maps 09:59 to early and 10:00 to midday (boundary)", () => {
    expect(getCurrentDaypart(wed(9, 59)).key).toBe("early");
    expect(getCurrentDaypart(wed(10, 0)).key).toBe("midday");
  });

  it("maps 16:59 to midday and 17:00 to evening (boundary)", () => {
    expect(getCurrentDaypart(wed(16, 59)).key).toBe("midday");
    expect(getCurrentDaypart(wed(17, 0)).key).toBe("evening");
  });

  it("derives CART window with true last second", () => {
    const d = getCurrentDaypart(wed(12));
    expect(d.cart).toEqual({
      startDate: "2026-07-15",
      startTime: "10:00:00",
      endDate: "2026-07-15",
      endTime: "16:59:59",
    });
  });

  it("covers midnight in early with 00:00:00 start", () => {
    const d = getCurrentDaypart(wed(0));
    expect(d.key).toBe("early");
    expect(d.cart.startTime).toBe("00:00:00");
    expect(d.cart.endTime).toBe("09:59:59");
  });
});

describe("getCurrentDaypart (weekend-native, v2)", () => {
  it("uses sat-early/sat-evening on Saturdays so pre-records match status", () => {
    expect(getCurrentDaypart(sat(8)).key).toBe("sat-early");
    expect(getCurrentDaypart(sat(12)).key).toBe("sat-early");
    expect(getCurrentDaypart(sat(18)).key).toBe("sat-evening");
  });

  it("uses sun-early before 5 PM and the live weekday evening key after", () => {
    expect(getCurrentDaypart(sun(8)).key).toBe("sun-early");
    expect(getCurrentDaypart(sun(18)).key).toBe("evening");
    expect(getCurrentDaypart(sun(18)).date).toBe("2026-07-19");
  });
});

describe("getDaypartForDate / getDaypartForKey", () => {
  it("builds a block for an explicit future date with that date's CART window", () => {
    const d = getDaypartForDate("midday", "2026-07-21");
    expect(d.cart).toEqual({
      startDate: "2026-07-21",
      startTime: "10:00:00",
      endDate: "2026-07-21",
      endTime: "16:59:59",
    });
  });

  it("resolves weekend keys from a Friday 'now' to the coming Sat/Sun", () => {
    expect(getDaypartForKey("sat-early", fri(9)).date).toBe("2026-07-18");
    expect(getDaypartForKey("sun-early", fri(9)).date).toBe("2026-07-19");
    expect(getDaypartForKey("sat-early", fri(9)).cart.endTime).toBe("16:59:59");
  });

  it("builds a weekday evening selected at 8 AM for today's date", () => {
    const d = getDaypartForKey("evening", wed(8));
    expect(d.date).toBe("2026-07-15");
    expect(d.cart.startTime).toBe("17:00:00");
  });
});

describe("blocksForDate (guideline weekend structure)", () => {
  it("weekdays get the standard trio", () => {
    expect(blocksForDate("2026-07-15")).toEqual(["early", "midday", "evening"]);
  });

  it("Saturday gets 2 recordings, Sunday gets sun-early + live evening", () => {
    expect(blocksForDate("2026-07-18")).toEqual(["sat-early", "sat-evening"]);
    expect(blocksForDate("2026-07-19")).toEqual(["sun-early", "evening"]);
  });

  it("daypartsForDate carries the covered date into every block", () => {
    const parts = daypartsForDate("2026-07-18");
    expect(parts.map((p) => p.date)).toEqual(["2026-07-18", "2026-07-18"]);
  });
});

describe("listUpcomingDays", () => {
  it("labels Today/Tomorrow then weekday+date, one entry per day", () => {
    const days = listUpcomingDays(wed(12), 3);
    expect(days.map((d) => d.label)).toEqual([
      "Today", "Tomorrow", "Friday Jul 17", "Saturday Jul 18",
    ]);
    expect(days[0]).toMatchObject({ date: "2026-07-15", isToday: true });
    expect(days[3].isToday).toBe(false);
  });
});

describe("greetingKeyFor", () => {
  it("maps weekday blocks to their greeting and evening variants to evening", () => {
    expect(greetingKeyFor("early")).toBe("morning");
    expect(greetingKeyFor("midday")).toBe("afternoon");
    expect(greetingKeyFor("evening")).toBe("evening");
    expect(greetingKeyFor("sat-evening")).toBe("evening");
  });

  it("returns null for spanning weekend blocks (no time-of-day greeting)", () => {
    expect(greetingKeyFor("sat-early")).toBeNull();
    expect(greetingKeyFor("sun-early")).toBeNull();
  });
});
