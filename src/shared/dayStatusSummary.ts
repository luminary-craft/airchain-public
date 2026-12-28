/**
 * Day status reduction — the ONE rule for "what state is this show in on this
 * day", used by every screen that describes a day: the To-Do week strip, the
 * day details window, the Calendar page tiles and the Today card.
 *
 * WHY it lives in shared/: the Today card is composed in the main process and
 * the other three in the renderer. They each had their own rule and disagreed
 * about the same day (Nov 2026 review); sharing this file is what keeps them
 * in step. Change the rule here, never in a caller.
 *
 * Reduces each expected profile's release-queue rows for one day to a single
 * status dot. WHY latest-row-wins (was worst-wins across all rows): rows
 * accumulate across retries and re-downloads — a failed attempt followed by a
 * successful re-run must show as released, not stay red forever; and a stale
 * re-download must not repaint an already-aired show as "in flight". The row
 * with the highest id is the most recent attempt and represents reality.
 */

export interface DayStatusRow {
  id: number;
  status: string;
}

export interface DayStatusCounts {
  released: number;
  scheduled: number;
  error: number;
  /** Expected profiles with no queue row for the day (nothing ingested yet). */
  missing: number;
}

/**
 * The profiles a given day is "about": those scheduled to air ∪ those that
 * actually have a release-queue row.
 *
 * WHY it lives here rather than inline: the week strip and the day-details
 * modal MUST agree on this set. They didn't — the strip took the union while
 * the modal listed only scheduled profiles, so a file whose airdate landed on a
 * day its profile isn't scheduled (date-shifted filenames, or a row with no
 * parsed airdate falling back to release_time) produced a dot with no matching
 * row in the modal. Observed as "4 green dots, 3 programs listed".
 *
 * Union direction is deliberate — reality beats expectation: a delivered file
 * must never be invisible just because the schedule disagrees about the day.
 *
 * @param scheduledProfileIds - Profiles whose schedule covers this weekday.
 * @param rowsByProfile - Release-queue rows for the day, keyed by profile id.
 * @returns Profile ids in a stable order: scheduled first, then row-only.
 */
export const dayProfileIds = (
  scheduledProfileIds: number[],
  rowsByProfile: Map<number, unknown>
): number[] => Array.from(new Set([...scheduledProfileIds, ...rowsByProfile.keys()]));

/**
 * Pick the row that represents a profile's day: highest id wins.
 *
 * Same latest-row-wins rule as summarizeDayStatuses, exported so detail views
 * show the journey for the SAME row the dot was computed from. The modal used
 * to sort by status rank instead, which could pick an older, further-along row
 * and disagree with its own dot.
 */
export const pickLatestRow = <T extends DayStatusRow>(rows: T[]): T | null => {
  const live = rows.filter((r) => r.status !== "cancelled");
  if (live.length === 0) return null;
  return live.reduce((a, b) => (b.id > a.id ? b : a));
};

export const summarizeDayStatuses = (
  profileIds: number[],
  rowsByProfile: Map<number, DayStatusRow[]>
): DayStatusCounts => {
  const counts: DayStatusCounts = { released: 0, scheduled: 0, error: 0, missing: 0 };

  for (const profileId of profileIds) {
    // WHY exclude cancelled: a cancelled row is a non-event; reality is the
    // latest attempt that was allowed to run.
    const rows = (rowsByProfile.get(profileId) ?? []).filter((r) => r.status !== "cancelled");

    if (rows.length === 0) {
      counts.missing++;
      continue;
    }

    const latest = rows.reduce((a, b) => (b.id > a.id ? b : a));

    if (latest.status === "error") {
      counts.error++;
    } else if (latest.status === "scheduled") {
      counts.scheduled++;
    } else if (
      latest.status === "processed" ||
      latest.status === "released" ||
      latest.status === "confirmed"
    ) {
      // WHY processed counts as released: for immediate-export shows the file
      // is already in the export folder — done. Only held/pending items are
      // genuinely "in flight".
      counts.released++;
    } else {
      // Unknown status — treat as in-flight rather than hiding it.
      counts.scheduled++;
    }
  }

  return counts;
};

/** The few numbers the To Do readout and headline show for today. */
export interface LineupSummary {
  /** Programs that have gone to air (or to the automation folder). */
  released: number;
  /** Programs in and held for their release time. */
  held: number;
  /** Programs with nothing usable yet: not in, still in the pipeline, or failed. */
  notIn: number;
  /** Rows (programs and promos) that need the operator. */
  needsAttention: number;
}

interface LineupRow {
  pipelineState: string;
  needsAttention?: string | null;
}

/**
 * Reduces today's lineup to the readout numbers.
 *
 * Lives beside the other day reductions so the big numbers at the top of
 * To Do can never disagree with the rows underneath them: both are computed
 * from the same lineup response.
 *
 * WHY promos are not in released/held/notIn: the readout answers "are today's
 * programs covered?". A promo is supporting material; mixing it in made
 * "6 of 6" mean different things on different days. Promos DO count toward
 * needsAttention, because that number is "how many things want you".
 *
 * @param lineup - The Today lineup, or null/undefined while it is loading.
 * @returns Zeroes for a missing lineup; never throws.
 */
export const summarizeLineup = (
  lineup: { programs?: LineupRow[]; promos?: LineupRow[] } | null | undefined
): LineupSummary => {
  const programs = lineup?.programs ?? [];
  const promos = lineup?.promos ?? [];
  const summary: LineupSummary = { released: 0, held: 0, notIn: 0, needsAttention: 0 };

  for (const row of programs) {
    if (row.pipelineState === "released") summary.released++;
    else if (row.pipelineState === "held") summary.held++;
    // Everything else (awaiting, downloaded, processed, error, anything new)
    // is "not ready to air yet" as far as the readout is concerned.
    else summary.notIn++;
  }
  for (const row of [...programs, ...promos]) {
    if (row.needsAttention != null) summary.needsAttention++;
  }
  return summary;
};
