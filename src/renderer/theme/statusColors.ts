/**
 * State-to-lamp mapping — the ONE place that decides how a state looks.
 *
 * The Console design's first rule is that colour means state and nothing
 * else. That only holds if no page picks a colour for itself, so every state
 * the app can be in is mapped here to a lamp colour and a word:
 *
 *   green  released / delivered
 *   blue   held: the file is in and standing by for its release time.
 *          Nothing is wrong and nothing is needed.
 *   amber  attention: needs the operator, or expected and not in yet
 *   red    missed or failed
 *   white  the engine is busy right now (downloading, processing)
 *   off    nothing to report yet
 *
 * WHY blue for held, not amber: a held file is finished and waiting for its
 * slot. When it was amber, operators read it as "programs not in yet". Amber
 * is kept for things that actually want a look.
 *
 * WHY every state has a word: a lamp alone fails anyone who cannot tell red
 * from green, and fails everyone on a washed-out monitor.
 *
 * An unknown state is shown unlit with its own name rather than hidden, so a
 * state added later is visible (if plain) until it is given a row here.
 */
import type { ThemeColors } from "./types";
import type { ProfileActivityStatus, TodayLineupEntry, ActivityEvent } from "../../shared/types";

export type LampColor = "green" | "blue" | "amber" | "red" | "white" | "off";

export interface Lamp {
  lamp: LampColor;
  /** Always non-empty: a state is never shown by colour alone. */
  word: string;
}

export interface DeliveryContext {
  /** The day this row belongs to has passed, so "not in" is a miss, not a wait. */
  pastDay?: boolean;
  /**
   * The day is still ahead. "Not in" is then simply normal: files arrive a
   * day or so before they air. WHY it matters: shown amber, a week strip was
   * a wall of amber for days nobody needed to look at, which taught the eye
   * to ignore amber. Only TODAY's missing file is worth a lit lamp.
   */
  futureDay?: boolean;
}

const titleCase = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "Unknown");

/**
 * Lamp for where a file is on its way to air.
 *
 * Accepts every spelling the app uses for the same thing: the database's
 * `pending`, the calendar's `scheduled` and the Today card's `held` are all
 * "held"; `missing` is the week strip's word for "expected, nothing in".
 *
 * @param state - release_queue status, TodayLineupEntry.pipelineState, a day
 *   status count key, or a promo tagging state.
 * @param ctx - Whether the day has passed (turns "not in yet" into "missed").
 */
export function lampForDelivery(state: string | null | undefined, ctx: DeliveryContext = {}): Lamp {
  switch (state) {
    case "released":
    case "confirmed":
      return { lamp: "green", word: "Released" };
    case "delivered":
      return { lamp: "green", word: "Delivered" };
    case "pending":
    case "scheduled":
    case "held":
      return { lamp: "blue", word: "Held" };
    case "awaiting_verification":
    case "manual_pending":
      return { lamp: "amber", word: "Needs you" };
    case "missing":
      if (ctx.pastDay) return { lamp: "red", word: "Missed" };
      if (ctx.futureDay) return { lamp: "off", word: "Not in yet" };
      return { lamp: "amber", word: "Not in yet" };
    case "error":
    case "failed":
      return { lamp: "red", word: "Error" };
    case "awaiting":
      return { lamp: "off", word: "Awaiting" };
    case "downloaded":
      return { lamp: "off", word: "Downloaded" };
    case "processed":
      return { lamp: "off", word: "Processed" };
    case "cancelled":
      return { lamp: "off", word: "Cancelled" };
    default:
      return { lamp: "off", word: titleCase(String(state ?? "")) };
  }
}

/**
 * Lamp for what the engine is doing with a show right now.
 *
 * Activity is not delivery, so being busy is white, never green: green must
 * only ever mean "this went to air".
 */
export function lampForActivity(state: ProfileActivityStatus["state"] | string): Lamp {
  switch (state) {
    case "downloading":
      return { lamp: "white", word: "Downloading" };
    case "processing":
      return { lamp: "white", word: "Processing" };
    case "polling-now":
      return { lamp: "white", word: "Checking" };
    case "polling-idle":
      return { lamp: "off", word: "Waiting" };
    case "watching":
      return { lamp: "off", word: "Watching" };
    case "idle":
      return { lamp: "off", word: "Idle" };
    case "paused":
      return { lamp: "amber", word: "Paused" };
    case "held":
    case "released":
    case "error":
      return lampForDelivery(state);
    default:
      return { lamp: "off", word: titleCase(String(state ?? "")) };
  }
}

/** The actual colour of a lamp in the active theme. */
export function lampColor(lamp: LampColor, colors: ThemeColors): string {
  switch (lamp) {
    case "green":
      return colors.semantic.success;
    case "blue":
      return colors.semantic.info;
    case "amber":
      return colors.semantic.warning;
    case "red":
      return colors.semantic.error;
    case "white":
      return colors.ink.darkest;
    case "off":
    default:
      return colors.ink.light;
  }
}

// ── Earlier helpers, kept as thin wrappers ──────────────────────────────────
// WHY they still exist: pages call these today. They now answer from the
// mapping above, so every page follows the new rules immediately; each page's
// own pass replaces the call with <StatusLamp>, after which these are deleted.

/** @deprecated Use lampForActivity + <StatusLamp>. */
export const getProfileStateColor = (
  state: ProfileActivityStatus["state"],
  colors: ThemeColors
): string => lampColor(lampForActivity(state).lamp, colors);

/** @deprecated Use lampForDelivery + <StatusLamp>. */
export const getPipelineStateColor = (
  state: TodayLineupEntry["pipelineState"],
  colors: ThemeColors
): string => lampColor(lampForDelivery(state).lamp, colors);

/** Colour for an activity log row, by level. Info is plain ink: not a state. */
export const getActivityLevelColor = (
  level: ActivityEvent["level"],
  colors: ThemeColors
): string => {
  switch (level) {
    case "warn":
      return colors.semantic.warning;
    case "error":
      return colors.semantic.error;
    case "info":
    default:
      return colors.ink.medium;
  }
};

/**
 * @deprecated Program and promo are told apart by a word, not a hue (a hue
 * would break the colour-means-state rule). Returns neutral ink for both.
 */
export const getCategorySwatch = (_kind: "program" | "promo", colors: ThemeColors): string =>
  colors.ink.medium;

/** @deprecated Use lampForDelivery + <StatusLamp>. */
export const getScheduleStatusColor = (
  kind: "released" | "scheduled" | "error",
  colors: ThemeColors
): string => lampColor(lampForDelivery(kind).lamp, colors);

/**
 * @deprecated Fixed hues for "downloading / processing / polling" broke the
 * colour-means-state rule. Kept only so existing imports compile; all three
 * are one neutral grey (6-digit hex, because callers append an alpha suffix).
 */
export const WORKFLOW_COLORS = {
  download: "#8d9197",
  process: "#8d9197",
  polling: "#8d9197",
} as const;
