/**
 * Pure list operations for the weather script variant pools (intros, sign-offs).
 *
 * WHY these exist as a module: the pools used to be edited as one textarea whose
 * value was `pool.join("\n")` and whose onChange was `value.split("\n")`. Any
 * stray Enter silently became a new variant — which is exactly what happened to
 * a sign-off of two sentences, such as
 *
 *   "That's your forecast from WXYZ. Listen online at wxyzradio.org."
 *
 * when it is split into two entries: the orphaned half is then read on its own
 * as a complete sign-off. Editing one entry per row makes that
 * class of accident impossible, and these helpers keep the array manipulation
 * out of the component where it can be tested.
 */

/** Replaces the entry at `index`. Out-of-range indices are a no-op. */
export function updateVariant(pool: string[], index: number, value: string): string[] {
  if (index < 0 || index >= pool.length) return pool;
  const next = [...pool];
  next[index] = value;
  return next;
}

/** Appends an empty entry for the user to type into. */
export function addVariant(pool: string[]): string[] {
  return [...pool, ""];
}

/**
 * Removes the entry at `index`.
 *
 * WHY it refuses to empty the pool: an empty pool makes the composer fall back
 * to built-in defaults, so "I deleted them all" would silently reinstate text
 * the user thought they had removed. Keeping one row makes the state visible.
 */
export function removeVariant(pool: string[], index: number): string[] {
  if (index < 0 || index >= pool.length) return pool;
  if (pool.length <= 1) return [""];
  return pool.filter((_, i) => i !== index);
}

/** Moves an entry one slot up or down; clamped at the ends. */
export function moveVariant(pool: string[], index: number, direction: -1 | 1): string[] {
  const target = index + direction;
  if (index < 0 || index >= pool.length || target < 0 || target >= pool.length) return pool;
  const next = [...pool];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/**
 * Cleans a pool for saving: trims each entry and drops blanks.
 *
 * WHY not also de-duplicate: two similar sign-offs may be intentional, and
 * silently dropping one would be a surprising edit of the user's content.
 */
export function cleanPool(pool: string[]): string[] {
  return pool.map((s) => s.trim()).filter(Boolean);
}

/**
 * Flags entries that look like a sentence fragment rather than a whole variant —
 * the fingerprint of an accidental line split.
 *
 * Advisory only: this drives a warning in the UI, never a refusal to save.
 *
 * Three signals, any of which is enough:
 *  1. starts lowercase — the tail of a sentence broken in half
 *  2. no terminal punctuation — the head of one
 *  3. dramatically shorter than its siblings
 *
 * WHY the relative length test rather than a fixed minimum: a fragment
 * such as "Listen on the internet at wxyzradio.org." starts
 * uppercase, ends with a full stop, and is 40 characters, so every absolute rule
 * misses it. What gives it away is that the other sign-offs in the same pool are
 * two or three times as long. A variant a fraction of the length of its neighbours is
 * almost always half of one.
 *
 * @returns indices of suspicious entries
 */
export function findSuspiciousVariants(pool: string[]): number[] {
  const entries = pool.map((s) => s.trim());
  const lengths = entries
    .filter(Boolean)
    .map((s) => s.length)
    .sort((a, b) => a - b);

  // Median is used rather than mean so one stray fragment doesn't drag the
  // threshold down far enough to excuse itself.
  const median = lengths.length
    ? lengths.length % 2
      ? lengths[(lengths.length - 1) / 2]
      : (lengths[lengths.length / 2 - 1] + lengths[lengths.length / 2]) / 2
    : 0;

  // WHY only with 3+ entries: with one or two, "shorter than the other" carries
  // no information — a two-line pool of one long and one short variant is a
  // perfectly reasonable thing to configure.
  const useRelative = lengths.length >= 3;
  const threshold = median * 0.4;

  const out: number[] = [];
  entries.forEach((s, i) => {
    if (!s) return;
    const startsLower = /^[a-z]/.test(s);
    const noTerminalPunctuation = !/[.!?…]$/.test(s);
    const runt = useRelative && s.length < threshold;
    if (startsLower || noTerminalPunctuation || runt) out.push(i);
  });
  return out;
}
