/**
 * Tests for deterministic weather variant selection.
 *
 * THE BUG: variant choice was a mutable counter advanced only on a completed
 * delivery. Compose scripts without delivering — which is most of what an
 * operator does — and the counter never moves, so every script opened and
 * closed identically. Observed live: the index sat on 17 for eleven days and
 * every script carried sign-off [1].
 *
 * The fix derives the variant from WHICH SCRIPT it is (date + daypart) instead
 * of from how many have been delivered. That keeps the original guarantee the
 * counter was protecting — reloading a script must not change it under the
 * announcer — while making consecutive scripts genuinely differ.
 */
import { describe, it, expect } from "vitest";
import { variantSeed, signoffSeedFor } from "../shared/variantSeed";
import type { WeatherDaypartKey } from "../shared/weatherTypes";

const ALL: WeatherDaypartKey[] = [
  "early",
  "midday",
  "evening",
  "sat-early",
  "sat-evening",
  "sun-early",
];

describe("variantSeed", () => {
  it("is stable for the same date and daypart", () => {
    // The property the old counter existed to protect: reloading the page must
    // not reshuffle the script the announcer is reading.
    expect(variantSeed("2026-08-06", "midday")).toBe(variantSeed("2026-08-06", "midday"));
  });

  it("differs between dayparts on the same day", () => {
    const seeds = ALL.map((k) => variantSeed("2026-08-06", k));
    expect(new Set(seeds).size).toBe(ALL.length);
  });

  it("differs between consecutive days for the same daypart", () => {
    expect(variantSeed("2026-08-07", "midday")).not.toBe(variantSeed("2026-08-06", "midday"));
  });

  it("advances by exactly one between adjacent slots in a day", () => {
    // Adjacency matters: a pool of N variants only guarantees "consecutive
    // scripts differ" if the seed moves by one each slot.
    expect(variantSeed("2026-08-06", "midday") - variantSeed("2026-08-06", "early")).toBe(1);
    expect(variantSeed("2026-08-06", "evening") - variantSeed("2026-08-06", "midday")).toBe(1);
  });

  it("never repeats a variant across consecutive weekday slots", () => {
    // The actual user-visible promise, checked against a 4-entry pool over a
    // fortnight of early/midday/evening slots.
    const pool = 4;
    const seen: number[] = [];
    for (let d = 1; d <= 14; d++) {
      const date = `2026-08-${String(d).padStart(2, "0")}`;
      for (const k of ["early", "midday", "evening"] as WeatherDaypartKey[]) {
        seen.push(variantSeed(date, k) % pool);
      }
    }
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i]).not.toBe(seen[i - 1]);
    }
  });

  it("exercises EVERY variant in the pool, not just the first few", () => {
    // REGRESSION: the per-day stride was 8, which shares a factor with a
    // four-entry pool, so (days * 8) % 4 was identically zero. Every day
    // restarted on the same intro — early always got [0], midday [1], evening
    // [2] — and variant [3] could never air on a weekday. Checking only that
    // consecutive slots differ misses this entirely, which is how it survived.
    for (const pool of [2, 3, 4, 5, 6]) {
      const used = new Set<number>();
      for (let d = 1; d <= 28; d++) {
        const date = `2026-08-${String(d).padStart(2, "0")}`;
        for (const k of ["early", "midday", "evening"] as WeatherDaypartKey[]) {
          used.add(variantSeed(date, k) % pool);
        }
      }
      expect(used.size).toBe(pool);
    }
  });

  it("does not lock a daypart to one variant", () => {
    // The other face of the same bug: midday must not always be variant 1.
    const pool = 4;
    const middays = new Set<number>();
    for (let d = 1; d <= 14; d++) {
      middays.add(variantSeed(`2026-08-${String(d).padStart(2, "0")}`, "midday") % pool);
    }
    expect(middays.size).toBeGreaterThan(1);
  });

  it("is non-negative so a modulo lands in range", () => {
    for (const k of ALL) expect(variantSeed("2026-08-06", k)).toBeGreaterThanOrEqual(0);
    // Well before the epoch date used internally, results must still be usable.
    expect(variantSeed("1999-01-01", "midday")).toBeGreaterThanOrEqual(0);
  });

  it("tolerates a malformed date without throwing", () => {
    // A bad date must degrade to *a* script, never crash the composer.
    expect(() => variantSeed("not-a-date", "midday")).not.toThrow();
    expect(Number.isFinite(variantSeed("not-a-date", "midday"))).toBe(true);
  });

  it("tolerates an unknown daypart key", () => {
    expect(() => variantSeed("2026-08-06", "brand-new" as WeatherDaypartKey)).not.toThrow();
  });
});

describe("signoffSeedFor", () => {
  it("decorrelates sign-offs from intros so pairings vary", () => {
    // With equal pool sizes a shared seed would pair intro[k] with signoff[k]
    // forever — the pool rotates but the COMBINATION never does.
    const intros = 4;
    const signoffs = 4;
    const pairs = new Set<string>();
    for (let s = 0; s < 16; s++) {
      pairs.add(`${s % intros}-${signoffSeedFor(s, intros) % signoffs}`);
    }
    expect(pairs.size).toBeGreaterThan(intros);
  });

  it("is stable for a given seed", () => {
    expect(signoffSeedFor(17, 4)).toBe(signoffSeedFor(17, 4));
  });

  it("still advances every slot", () => {
    // Must not stall, or sign-offs would repeat back to back.
    for (let s = 0; s < 12; s++) {
      expect(signoffSeedFor(s + 1, 4)).toBeGreaterThan(signoffSeedFor(s, 4));
    }
  });

  it("handles an empty or single-entry intro pool without dividing by zero", () => {
    expect(Number.isFinite(signoffSeedFor(5, 0))).toBe(true);
    expect(Number.isFinite(signoffSeedFor(5, 1))).toBe(true);
  });
});
