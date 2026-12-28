/**
 * Sort ProfileActivityStatus rows for MissionControl's grid.
 *
 * Bucket order (worst-active on top, errors at bottom):
 *   1. Active   — downloading, processing, polling-now
 *   2. Imminent — held (asc by releaseTime), polling-idle (asc by nextPollAt)
 *   3. Idle     — idle, watching, released
 *   4. Faulted  — error, paused
 *
 * Within a bucket, tiebreaker is lastEventAt descending so the most-recently-
 * touched row floats to the top of its bucket.
 */
import type { ProfileActivityStatus, ProfileActivityState } from "../../../shared/types";

const BUCKET: Record<ProfileActivityState, number> = {
  downloading: 1,
  processing:  1,
  "polling-now": 1,
  held:        2,
  "polling-idle": 2,
  idle:     3,
  watching: 3,
  released: 3,
  error:    4,
  paused:   4,
};

export const sortProfileActivity = (
  rows: ProfileActivityStatus[],
): ProfileActivityStatus[] => {
  return rows.slice().sort((a, b) => {
    const ba = BUCKET[a.state];
    const bb = BUCKET[b.state];
    if (ba !== bb) return ba - bb;

    // Same bucket — apply per-state secondary key.
    if (a.state === "held" && b.state === "held") {
      const ra = a.releaseTime ? new Date(a.releaseTime).getTime() : Number.POSITIVE_INFINITY;
      const rb = b.releaseTime ? new Date(b.releaseTime).getTime() : Number.POSITIVE_INFINITY;
      if (ra !== rb) return ra - rb;
    }
    if (a.state === "polling-idle" && b.state === "polling-idle") {
      const ra = a.nextPollAt ? new Date(a.nextPollAt).getTime() : Number.POSITIVE_INFINITY;
      const rb = b.nextPollAt ? new Date(b.nextPollAt).getTime() : Number.POSITIVE_INFINITY;
      if (ra !== rb) return ra - rb;
    }

    // Tiebreaker: lastEventAt descending (most-recent first)
    return new Date(b.lastEventAt).getTime() - new Date(a.lastEventAt).getTime();
  });
};
