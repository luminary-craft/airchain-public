/**
 * Decides whether an already-downloaded update may be installed right now.
 *
 * Installing means quitting and relaunching the app. On a machine that is
 * delivering audio to air, that is only safe in a narrow window: overnight,
 * and only when nothing is about to be released. This module is the gate; it
 * is deliberately pure so the rules can be tested without an updater, a clock,
 * or a database.
 */

/** settings.json keys for the updater. */
export const UPDATE_KEYS = {
  enabled: "updates.enabled",
  quietStartHour: "updates.quietStartHour",
  quietEndHour: "updates.quietEndHour",
} as const;

export interface UpdateSettings {
  enabled: boolean;
  quietStartHour: number;
  quietEndHour: number;
}

/** Overnight by default: 3am–4am, well clear of any normal release time. */
export const UPDATE_DEFAULTS: UpdateSettings = {
  enabled: true,
  quietStartHour: 3,
  quietEndHour: 4,
};

/**
 * Coerces raw settings.json values into a usable update configuration.
 *
 * WHY strict hour validation: an out-of-range or fractional hour would make
 * isWithinWindow() compare against something that can never match, so updates
 * would stop happening with no error anywhere. Falling back to the documented
 * default is far easier to diagnose than a window that silently never opens.
 */
export function resolveUpdateSettings(raw: Record<string, unknown>): UpdateSettings {
  const asHour = (value: unknown, fallback: number): number => {
    const n = typeof value === "string" ? Number(value) : value;
    return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 23 ? n : fallback;
  };

  const enabledRaw = raw[UPDATE_KEYS.enabled];
  const enabled =
    typeof enabledRaw === "boolean"
      ? enabledRaw
      : typeof enabledRaw === "string"
        ? enabledRaw.toLowerCase() !== "false"
        : UPDATE_DEFAULTS.enabled;

  return {
    enabled,
    quietStartHour: asHour(raw[UPDATE_KEYS.quietStartHour], UPDATE_DEFAULTS.quietStartHour),
    quietEndHour: asHour(raw[UPDATE_KEYS.quietEndHour], UPDATE_DEFAULTS.quietEndHour),
  };
}

export interface InstallDecisionInput {
  /** Current local time. */
  now: Date;
  /** Local hour the quiet window opens (inclusive), 0-23. */
  quietStartHour: number;
  /** Local hour the quiet window closes (exclusive), 0-23. */
  quietEndHour: number;
  /** True once electron-updater reports update-downloaded. */
  updateReady: boolean;
  /** Soonest pending release, or null when the queue is empty. */
  nextReleaseAt: Date | null;
  /** A release this close (or closer) blocks the restart. */
  guardMinutes: number;
}

export interface InstallDecision {
  install: boolean;
  /** Human-readable rationale — always logged, so "why didn't it update?" is answerable. */
  reason: string;
}

/**
 * True when `hour` falls in [start, end).
 *
 * Handles a window that wraps past midnight (e.g. 23 → 2). A zero-length
 * window (start === end) is treated as "never" rather than "always": a
 * misconfiguration should stop updates, not authorise them at any hour.
 */
function isWithinWindow(hour: number, start: number, end: number): boolean {
  if (start === end) return false;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

/**
 * Applies the install gate.
 *
 * Order matters: cheapest and most common rejection first, so the logged
 * reason names the actual blocker rather than an incidental one.
 */
export function shouldInstallUpdate(input: InstallDecisionInput): InstallDecision {
  const { now, quietStartHour, quietEndHour, updateReady, nextReleaseAt, guardMinutes } = input;

  if (!updateReady) {
    return { install: false, reason: "no update downloaded" };
  }

  if (!isWithinWindow(now.getHours(), quietStartHour, quietEndHour)) {
    return {
      install: false,
      reason: `outside install window ${quietStartHour}:00-${quietEndHour}:00 (now ${now.getHours()}:00)`,
    };
  }

  if (nextReleaseAt) {
    const minutesAway = (nextReleaseAt.getTime() - now.getTime()) / 60000;
    // WHY <= rather than <: a release exactly guardMinutes away is still inside
    // the margin we promised to leave. WHY no lower bound: a negative value
    // means the release is overdue and the scheduler is about to fire it —
    // the worst possible moment to restart.
    if (minutesAway <= guardMinutes) {
      return {
        install: false,
        reason: `release due in ${Math.round(minutesAway)} min (guard ${guardMinutes} min)`,
      };
    }
  }

  return { install: true, reason: "inside install window, no imminent release" };
}
