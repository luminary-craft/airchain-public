/**
 * Poll cadence for the Settings "Software Updates" card.
 *
 * WHY polling at all: the updater's state advances on its own — a check starts,
 * a download runs for minutes, a background check fires every 6 hours — but the
 * main process has no push channel to the renderer for it. Reading once on
 * mount left the card showing "Checking…" for the entire download, which only
 * corrected itself when the page was unmounted and remounted.
 */

/** While a check or download is running: fast enough to look live. */
export const POLL_FAST_MS = 1500;

/** Settled: slow enough to be free, quick enough to notice a background check. */
export const POLL_SLOW_MS = 30_000;

/** States that advance on their own and therefore need the fast cadence. */
const TRANSIENT_STATES = new Set(["checking", "downloading"]);

/**
 * Chooses how often to re-read updater status for a given state.
 *
 * @param state - the updater's reported state
 * @returns interval in ms, or null when polling is pointless
 */
export function getStatusPollInterval(state: string): number | null {
  // Nothing in the main process can change a disabled updater, so any polling
  // would be pure waste.
  if (state === "disabled") return null;

  // WHY unknown states fall through to the slow cadence rather than null: a
  // state added later must degrade to "refresh occasionally", never to a
  // display that silently stops updating.
  return TRANSIENT_STATES.has(state) ? POLL_FAST_MS : POLL_SLOW_MS;
}
