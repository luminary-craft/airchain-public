/**
 * Tests for the per-profile activity grid sort order.
 *
 * Sort buckets (worst-active-on-top, errors-on-bottom):
 *   1. Active:    downloading, processing, polling-now
 *   2. Imminent:  held (asc release time), polling-idle (asc next poll)
 *   3. Idle:      idle, watching, released
 *   4. Faulted:   error, paused
 *
 * Tiebreaker within bucket: lastEventAt descending.
 */
import { describe, it, expect } from "vitest";
import { sortProfileActivity } from "../renderer/components/missionControl/sortProfileActivity";
import type { ProfileActivityStatus } from "../shared/types";

const make = (
  profileId: number,
  state: ProfileActivityStatus["state"],
  extra: Partial<ProfileActivityStatus> = {},
): ProfileActivityStatus => ({
  profileId,
  profileName: `Profile ${profileId}`,
  state,
  detail: "",
  lastEventAt: "2026-04-30T14:00:00.000Z",
  ...extra,
});

describe("sortProfileActivity", () => {
  it("places active states (downloading/processing/polling-now) before everything else", () => {
    const input: ProfileActivityStatus[] = [
      make(1, "idle"),
      make(2, "error"),
      make(3, "downloading"),
      make(4, "watching"),
      make(5, "processing"),
    ];
    const out = sortProfileActivity(input);
    expect(out.slice(0, 2).map((p) => p.state).sort()).toEqual(["downloading", "processing"]);
  });

  it("orders 'held' rows by release time ascending (soonest first)", () => {
    const input: ProfileActivityStatus[] = [
      make(1, "held", { releaseTime: "2026-04-30T20:00:00.000Z" }),
      make(2, "held", { releaseTime: "2026-04-30T15:00:00.000Z" }),
      make(3, "held", { releaseTime: "2026-04-30T18:00:00.000Z" }),
    ];
    const out = sortProfileActivity(input);
    expect(out.map((p) => p.profileId)).toEqual([2, 3, 1]);
  });

  it("orders 'polling-idle' rows by next-poll time ascending", () => {
    const input: ProfileActivityStatus[] = [
      make(1, "polling-idle", { nextPollAt: "2026-04-30T14:30:00.000Z" }),
      make(2, "polling-idle", { nextPollAt: "2026-04-30T14:15:00.000Z" }),
    ];
    const out = sortProfileActivity(input);
    expect(out.map((p) => p.profileId)).toEqual([2, 1]);
  });

  it("places error and paused at the bottom", () => {
    const input: ProfileActivityStatus[] = [
      make(1, "error"),
      make(2, "watching"),
      make(3, "paused"),
      make(4, "downloading"),
    ];
    const out = sortProfileActivity(input);
    expect(out[out.length - 1].state).toMatch(/error|paused/);
    expect(out[out.length - 2].state).toMatch(/error|paused/);
    expect(out[0].state).toBe("downloading");
  });

  it("falls back to lastEventAt descending within the same bucket", () => {
    const input: ProfileActivityStatus[] = [
      make(1, "idle", { lastEventAt: "2026-04-30T10:00:00.000Z" }),
      make(2, "idle", { lastEventAt: "2026-04-30T14:00:00.000Z" }),
      make(3, "idle", { lastEventAt: "2026-04-30T12:00:00.000Z" }),
    ];
    const out = sortProfileActivity(input);
    expect(out.map((p) => p.profileId)).toEqual([2, 3, 1]);
  });
});
