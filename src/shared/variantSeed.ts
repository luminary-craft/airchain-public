/**
 * Deterministic variant selection for weather scripts.
 *
 * WHY this replaced a counter: variant choice used to be a mutable
 * `introRotationIndex` / `signoffRotationIndex` pair in settings.json, advanced
 * only when a recording was successfully delivered. That protected a real
 * property — reloading the Weather page must not reshuffle the script an
 * announcer is mid-way through reading — but it had a worse failure mode.
 * Composing scripts without delivering is most of what an operator does, and in
 * that state the counter never moves, so every script opens and closes
 * identically. Seen live: the index sat on 17 for eleven days while every script
 * carried the same sign-off.
 *
 * Deriving the variant from WHICH SCRIPT it is — its date and daypart — keeps
 * the stability guarantee (the same slot always yields the same text) and makes
 * consecutive scripts differ whether or not anything was delivered. It also
 * removes a write-on-read that raced the settings modal.
 */
import type { WeatherDaypartKey } from "./weatherTypes";

/**
 * Slot order within a day.
 *
 * WHY a fixed list rather than the daypart definitions: the ordering here only
 * needs to be stable and adjacent, and pinning it locally means adding a new
 * daypart cannot silently renumber every existing slot.
 */
const DAYPART_ORDER: WeatherDaypartKey[] = [
  "early",
  "midday",
  "evening",
  "sat-early",
  "sat-evening",
  "sun-early",
];

/**
 * Slots reserved per day.
 *
 * MUST be prime (and greater than the daypart count). It is not just spacing:
 * the per-day stride is what carries rotation ACROSS days, and `seed % poolSize`
 * aliases badly when the two share a factor. An earlier value of 8 with a
 * four-entry pool made `(days * 8) % 4` identically zero, so every day restarted
 * on the same intro — early always got variant 0, midday 1, evening 2, and the
 * fourth variant could never air on a weekday at all.
 *
 * A prime is coprime with every realistic pool size, so each day's block starts
 * at a different offset and the whole pool is exercised. 11 also leaves headroom
 * for more dayparts than the six that exist today.
 */
const SLOTS_PER_DAY = 11;

const MS_PER_DAY = 86_400_000;

/**
 * A monotonically increasing number identifying one script slot.
 *
 * Adjacent slots differ by exactly 1, which is what guarantees that a pool of N
 * variants never repeats across consecutive scripts — a hash would collide
 * occasionally and put the same sign-off out twice in a row.
 *
 * @param dateISO    - YYYY-MM-DD the script covers
 * @param daypartKey - which block of that day
 * @returns a non-negative integer; equal inputs always give equal output
 */
export function variantSeed(dateISO: string, daypartKey: WeatherDaypartKey): number {
  const parsed = Date.parse(`${String(dateISO).slice(0, 10)}T00:00:00Z`);
  // WHY a fallback rather than a throw: a malformed date must still yield *a*
  // script. Losing rotation is a blemish; failing to compose is an outage.
  const days = Number.isNaN(parsed) ? 0 : Math.floor(parsed / MS_PER_DAY);

  const ordinal = DAYPART_ORDER.indexOf(daypartKey);
  // An unrecognised key sorts after the known ones instead of colliding with
  // "early" at index 0, which would make two different blocks share a script.
  const slot = ordinal === -1 ? DAYPART_ORDER.length : ordinal;

  // Offset keeps the result non-negative for dates before 1970.
  return Math.abs(days) * SLOTS_PER_DAY + slot;
}

/**
 * Seed for the sign-off pool, derived from the intro seed.
 *
 * WHY not just reuse the seed: with equally sized pools, `seed % n` would pair
 * intro[k] with signoff[k] every single time. Each pool would rotate correctly
 * while the COMBINATION never varied. Adding one extra step per completed lap of
 * the intro pool drifts the pairing without ever stalling — sign-offs still
 * advance on every slot, so they never repeat back to back.
 *
 * @param seed       - value from variantSeed()
 * @param introCount - size of the intro pool (0 is tolerated)
 */
export function signoffSeedFor(seed: number, introCount: number): number {
  const lap = introCount > 0 ? Math.floor(seed / introCount) : 0;
  return seed + lap;
}
