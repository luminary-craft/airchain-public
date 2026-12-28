/**
 * Formats a seconds-until value as a short, glanceable duration.
 *
 * WHY this exists: the Mission Control activity row built its countdown as raw
 * mm:ss, so a profile polling on a daily cron read "next check in 1440:00".
 * Correct, and unreadable — the operator has to do arithmetic to learn "about a
 * day". Weeks/days/hours make the common cases legible at a glance.
 *
 * Deliberately capped at TWO units. "1w 2d 3h 4m 5s" is not a status line, and
 * the smaller units stop mattering once the larger ones are in play.
 */

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/**
 * @param seconds - Seconds remaining. Zero or negative renders as "now", since
 *   a cron that has just fired must not display as "-3s".
 * @returns e.g. "45s", "1m 30s", "5h 12m", "2d 3h", "1w 2d", "now".
 */
export function formatCountdown(seconds: number): string {
  const total = Math.round(seconds);
  if (!Number.isFinite(total) || total <= 0) return "now";

  // Largest unit first; the second unit is the remainder in the next unit down,
  // omitted when zero so we render "5h" rather than "5h 0m".
  const pick = (big: number, bigLabel: string, small: number, smallLabel: string): string => {
    const b = Math.floor(total / big);
    const s = Math.floor((total % big) / small);
    return s > 0 ? `${b}${bigLabel} ${s}${smallLabel}` : `${b}${bigLabel}`;
  };

  if (total >= WEEK) return pick(WEEK, "w", DAY, "d");
  if (total >= DAY) return pick(DAY, "d", HOUR, "h");
  if (total >= HOUR) return pick(HOUR, "h", MINUTE, "m");
  if (total >= MINUTE) return pick(MINUTE, "m", 1, "s");
  return `${total}s`;
}

/**
 * Short note about files a show is holding for a later release, appended to
 * its line in the engine pane, e.g. "2 held, next release in 5h 12m".
 *
 * WHY a note and not a state of its own: nearly every show has a file held for
 * its next airing nearly all the time. Showing "held" as the show's state
 * would permanently replace "next check in…" / "watching folder", which is
 * what the operator needs when wondering whether the engine is still looking.
 *
 * @param heldCount - Files waiting for their release time.
 * @param nextReleaseMs - Epoch ms of the soonest release among them.
 * @param nowMs - Current epoch ms (passed in so this stays pure and testable).
 * @returns The note, or "" when there is nothing held or the inputs are unusable.
 */
export function formatHeldNote(
  heldCount: number,
  nextReleaseMs: number | null | undefined,
  nowMs: number
): string {
  if (!Number.isFinite(heldCount) || heldCount <= 0) return "";
  if (typeof nextReleaseMs !== "number" || !Number.isFinite(nextReleaseMs)) {
    return `${heldCount} held`;
  }
  // A release time already in the past means the scheduler is about to send
  // it (it checks on a timer); "due now" is truer than a negative countdown.
  if (nextReleaseMs <= nowMs) return `${heldCount} held, release due now`;
  return `${heldCount} held, next release in ${formatCountdown((nextReleaseMs - nowMs) / 1000)}`;
}
