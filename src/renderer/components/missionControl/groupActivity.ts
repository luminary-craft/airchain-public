/**
 * MissionControl — activity grouping
 *
 * The engine activity ring is dominated by repetitive events — e.g. hourly
 * news downloads for the same profile — which push everything else out of
 * view. This collapses runs of the same kind of event into a single group so
 * distinct activity (other shows, releases, errors) stays visible.
 *
 * Grouping rule ("merge per show + type"):
 *   - INFO events that share the same (category, profileId) merge into one
 *     group carrying a count and a time span.
 *   - WARN / ERROR events NEVER merge — each stays its own row so problems
 *     always stand out, never hidden behind a count.
 *
 * Groups are returned newest-first by their latest event.
 */
import type { ActivityEvent } from "../../../shared/types";

export interface ActivityGroup {
  /** Stable-ish key for React lists. */
  key: string;
  level: ActivityEvent["level"];
  category: ActivityEvent["category"];
  profileId?: number;
  profileName?: string;
  /** Message of the most recent event in the group. */
  latestMessage: string;
  /** ISO timestamp of the most recent event in the group. */
  latestAt: string;
  /** ISO timestamp of the oldest event in the group (for "since HH:MM"). */
  firstAt: string;
  /** How many raw events this group represents (>= 1). */
  count: number;
}

/**
 * Collapses an activity event list into grouped rows.
 *
 * @param events - Raw events in any order (typically newest-first).
 * @returns Grouped rows, newest-first by latest event time.
 */
export const groupActivityEvents = (events: ActivityEvent[]): ActivityGroup[] => {
  const groups = new Map<string, ActivityGroup>();

  events.forEach((ev, idx) => {
    // Only info-level events are eligible to merge. Warn/error get a unique key
    // (index-based) so each remains its own group.
    const mergeable = ev.level === "info";
    const key = mergeable
      ? `${ev.category}:${ev.profileId ?? "none"}`
      : `single:${idx}`;

    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        key,
        level: ev.level,
        category: ev.category,
        profileId: ev.profileId,
        profileName: ev.profileName,
        latestMessage: ev.message,
        latestAt: ev.at,
        firstAt: ev.at,
        count: 1,
      });
      return;
    }

    existing.count += 1;
    // Track the newest event's message + time and the oldest time, regardless
    // of the order events arrive in (don't assume the input is pre-sorted).
    if (new Date(ev.at).getTime() > new Date(existing.latestAt).getTime()) {
      existing.latestAt = ev.at;
      existing.latestMessage = ev.message;
    }
    if (new Date(ev.at).getTime() < new Date(existing.firstAt).getTime()) {
      existing.firstAt = ev.at;
    }
  });

  return Array.from(groups.values()).sort(
    (a, b) => new Date(b.latestAt).getTime() - new Date(a.latestAt).getTime()
  );
};

/** Human verb for a grouped (count > 1) row, keyed by category. */
const CATEGORY_VERB: Record<ActivityEvent["category"], string> = {
  poll: "Polled",
  download: "Downloaded",
  process: "Processed",
  release: "Released",
  error: "Errors",
};

/**
 * Display label for a group.
 *
 * Single events show their full, self-descriptive message. Merged groups show
 * a compact "<Verb> ×N" summary so repetition reads at a glance.
 */
export const groupLabel = (g: ActivityGroup): string =>
  g.count > 1 ? `${CATEGORY_VERB[g.category]} ×${g.count}` : g.latestMessage;
