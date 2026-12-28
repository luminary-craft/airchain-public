/**
 * Tests for the week-view day status reduction (latest-row-wins).
 *
 * Regression context: the old inline logic was worst-wins across ALL rows for
 * the day, so one stale failed attempt kept a profile red even after a later
 * successful re-run — the "color marker doesn't reflect reality" bug.
 */
import { describe, it, expect } from "vitest";
import {
    summarizeDayStatuses,
    dayProfileIds,
    pickLatestRow,
    type DayStatusRow,
  summarizeLineup,
} from "../shared/dayStatusSummary";

const rows = (entries: Array<[number, string]>): DayStatusRow[] =>
    entries.map(([id, status]) => ({ id, status }));

describe("dayProfileIds", () => {
    it("includes profiles that have rows but are not scheduled that weekday", () => {
        // The "4 green dots, 3 programs listed" bug: profile 7 delivered a file
        // for this day but isn't on the schedule for it. It must still appear.
        const m = new Map<number, DayStatusRow[]>([[7, rows([[10, "released"]])]]);
        expect(dayProfileIds([1, 2], m)).toEqual([1, 2, 7]);
    });

    it("does not duplicate a profile that is both scheduled and has rows", () => {
        const m = new Map<number, DayStatusRow[]>([[1, rows([[10, "released"]])]]);
        expect(dayProfileIds([1, 2], m)).toEqual([1, 2]);
    });

    it("returns scheduled profiles when there are no rows at all", () => {
        expect(dayProfileIds([3, 4], new Map())).toEqual([3, 4]);
    });

    it("agrees with summarizeDayStatuses on the total dot count", () => {
        // The invariant that was violated: every id counted here gets exactly
        // one dot, so the buckets must sum to the id count.
        const m = new Map<number, DayStatusRow[]>([[7, rows([[10, "released"]])]]);
        const ids = dayProfileIds([1, 2], m);
        const c = summarizeDayStatuses(ids, m);
        expect(c.released + c.scheduled + c.error + c.missing).toBe(ids.length);
    });
});

describe("pickLatestRow", () => {
    it("returns the highest-id row, matching the dot reduction", () => {
        expect(pickLatestRow(rows([[10, "released"], [20, "error"]]))?.id).toBe(20);
    });

    it("skips cancelled rows", () => {
        expect(pickLatestRow(rows([[10, "released"], [20, "cancelled"]]))?.id).toBe(10);
    });

    it("returns null when there is nothing live", () => {
        expect(pickLatestRow(rows([[10, "cancelled"]]))).toBeNull();
        expect(pickLatestRow([])).toBeNull();
    });
});

describe("summarizeDayStatuses", () => {
    it("uses the LATEST row, not the worst: error then successful retry shows released", () => {
        const m = new Map([[1, rows([[10, "error"], [20, "released"]])]]);
        expect(summarizeDayStatuses([1], m)).toEqual({
            released: 1,
            scheduled: 0,
            error: 0,
            missing: 0,
        });
    });

    it("shows error when the latest attempt failed after an earlier success", () => {
        const m = new Map([[1, rows([[10, "released"], [20, "error"]])]]);
        expect(summarizeDayStatuses([1], m).error).toBe(1);
    });

    it("maps scheduled to the in-flight bucket", () => {
        const m = new Map([[2, rows([[11, "scheduled"]])]]);
        expect(summarizeDayStatuses([2], m).scheduled).toBe(1);
    });

    it("counts processed and confirmed as released (delivered = done)", () => {
        // WHY: immediate-export shows park at "processed" with the file already
        // in the export folder — the month/week views must show them as in.
        const m = new Map([
            [1, rows([[10, "confirmed"]])],
            [2, rows([[11, "processed"]])],
        ]);
        expect(summarizeDayStatuses([1, 2], m).released).toBe(2);
    });

    it("ignores cancelled rows entirely", () => {
        // Latest row is cancelled → the previous real attempt represents reality.
        const m = new Map([[1, rows([[10, "released"], [20, "cancelled"]])]]);
        expect(summarizeDayStatuses([1], m).released).toBe(1);
        // Only-cancelled rows → nothing ever ran → missing.
        const only = new Map([[2, rows([[30, "cancelled"]])]]);
        expect(summarizeDayStatuses([2], only).missing).toBe(1);
    });

    it("counts expected profiles with no rows as missing", () => {
        expect(summarizeDayStatuses([1, 2], new Map()).missing).toBe(2);
    });

    it("rows from other profiles never bleed in", () => {
        const m = new Map([[99, rows([[10, "error"]])]]);
        expect(summarizeDayStatuses([1], m)).toEqual({
            released: 0,
            scheduled: 0,
            error: 0,
            missing: 1,
        });
    });
});

describe("summarizeLineup", () => {
  // The big numbers at the top of To Do. They are counted from the same
  // lineup the rows are drawn from, so they cannot disagree with the rows.
  const row = (pipelineState: string, needsAttention: string | null = null) => ({ pipelineState, needsAttention });

  it("counts programs as released, held, or not in", () => {
    const s = summarizeLineup({
      programs: [row("released"), row("released"), row("held"), row("awaiting"), row("error", "retry")],
      promos: [],
    });
    expect(s).toMatchObject({ released: 2, held: 1, notIn: 2 });
  });

  it("treats in-pipeline and unknown states as not in: nothing is ready to air", () => {
    const s = summarizeLineup({ programs: [row("downloaded"), row("processed"), row("something-new")] });
    expect(s.notIn).toBe(3);
  });

  it("leaves promos out of the program counts", () => {
    // "Are today's programs covered?" must not change with the promo count.
    const s = summarizeLineup({ programs: [row("released")], promos: [row("released"), row("held")] });
    expect(s).toMatchObject({ released: 1, held: 0, notIn: 0 });
  });

  it("counts everything that needs the operator, promos included", () => {
    const s = summarizeLineup({
      programs: [row("error", "retry"), row("released")],
      promos: [row("processed", "verify"), row("processed", "tag"), row("released")],
    });
    expect(s.needsAttention).toBe(3);
  });

  it("returns zeroes while the lineup is still loading", () => {
    for (const missing of [null, undefined, {}]) {
      expect(summarizeLineup(missing)).toEqual({ released: 0, held: 0, notIn: 0, needsAttention: 0 });
    }
  });
});
