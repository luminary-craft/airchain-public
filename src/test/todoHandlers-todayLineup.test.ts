/**
 * Tests for the todayLineup composition logic.
 *
 * The handler queries profiles + release_queue for today's date and
 * composes them into TodayLineupResponse. We test the composition function
 * (extracted from the handler) against fixtures so these tests run without
 * booting SQLite or the full Electron app.
 */
import { describe, it, expect } from "vitest";
import { composeTodayLineup } from "../main/ipc/todayLineupComposer";
import type { IShowProfile } from "../shared/types";

// A Tuesday-scheduled profile. DayScheduleEntry uses `airtime` (not `time`).
// Dow "2" = Tuesday in JS's getDay() Sunday-first scheme.
const profileA: IShowProfile = {
  id: 1,
  name: "Top 40",
  active: true,
  // DayScheduleEntry shape (src/shared/types.ts:517) is { airtime, releaseTime? }
  // — there's no 'enabled' or 'time' field. Presence of the entry IS the enable.
  schedule: { enabled: true, daySchedule: { "2": { airtime: "15:00" } } } as any,
  promo: { enabled: false } as any,
} as unknown as IShowProfile;

describe("composeTodayLineup", () => {
  it("returns empty arrays when no profiles air today", () => {
    // Thursday → dow "4", but profileA is scheduled for Tuesday (dow "2")
    const result = composeTodayLineup({
      todayIso: "2026-04-30",
      dayOfWeek: "4",
      activeProfiles: [profileA],
      queueRows: [],
    });
    expect(result.programs).toHaveLength(0);
    expect(result.promos).toHaveLength(0);
  });

  it("returns one program entry with state 'awaiting' when no queue row exists", () => {
    // 2026-04-28 is a Tuesday → dow "2" matches profileA's schedule
    const result = composeTodayLineup({
      todayIso: "2026-04-28",
      dayOfWeek: "2",
      activeProfiles: [profileA],
      queueRows: [],
    });
    expect(result.programs).toHaveLength(1);
    expect(result.programs[0]).toMatchObject({
      profileId: 1,
      profileName: "Top 40",
      airtime: "15:00",
      isPromo: false,
      pipelineState: "awaiting",
      needsAttention: null,
    });
  });

  it("derives needsAttention='verify' when promo has tagging_state='awaiting_verification'", () => {
    const promoProfile: IShowProfile = {
      ...profileA,
      id: 2,
      name: "Promo X",
      promo: { enabled: true } as any,
    };
    const result = composeTodayLineup({
      todayIso: "2026-04-28",
      dayOfWeek: "2",
      activeProfiles: [promoProfile],
      queueRows: [
        {
          id: 99,
          profile_id: 2,
          status: "processed",
          release_time: "2026-04-28T20:55:00.000Z",
          parsed_airdate: "2026-04-28",
          file_path: "/tmp/x.wav",
          tagging_state: "awaiting_verification",
          is_promo: 1,
          error_message: null,
        },
      ],
    });
    expect(result.promos[0].needsAttention).toBe("verify");
  });

  it("counts errors and late deliveries in alerts", () => {
    const result = composeTodayLineup({
      todayIso: "2026-04-28",
      dayOfWeek: "2",
      activeProfiles: [profileA],
      queueRows: [
        {
          id: 1,
          profile_id: 1,
          status: "error",
          release_time: "2026-04-28T20:55:00.000Z",
          parsed_airdate: "2026-04-28",
          file_path: "/tmp/a.wav",
          tagging_state: null,
          is_promo: 0,
          error_message: "ffmpeg crash",
        },
      ],
    });
    expect(result.alerts.errorCount).toBe(1);
  });

  // ── Agreement with the week strip and day details (Nov 2026) ─────────────
  // Each case below is a way the Today card used to contradict the other
  // screens about the same day, found by running them against live data.

  /** A show with promos enabled, scheduled on Tuesday. */
  const showWithPromo: IShowProfile = {
    ...profileA,
    id: 2,
    name: "Music To You",
    promo: { enabled: true } as any,
  };

  const row = (over: Record<string, unknown>) => ({
    id: 1,
    profile_id: 2,
    status: "released",
    release_time: "2026-04-28T10:00:00.000Z",
    parsed_airdate: "2026-04-28",
    file_path: "/tmp/x.wav",
    tagging_state: null,
    is_promo: 0,
    error_message: null,
    ...over,
  });

  const tuesday = (activeProfiles: IShowProfile[], queueRows: any[]) =>
    composeTodayLineup({ todayIso: "2026-04-28", dayOfWeek: "2", activeProfiles, queueRows });

  it("lists a show with promos under programs AND promos, each with its own state", () => {
    // Was: the show appeared under Promos only, with whichever row was further
    // along — a released promo made a still-held program read "Released".
    const result = tuesday(
      [showWithPromo],
      [row({ id: 10, status: "pending", is_promo: 0 }), row({ id: 11, status: "released", is_promo: 1 })]
    );

    expect(result.programs).toHaveLength(1);
    expect(result.programs[0]).toMatchObject({ profileId: 2, isPromo: false, pipelineState: "held", releaseQueueId: 10 });
    expect(result.promos).toHaveLength(1);
    expect(result.promos[0]).toMatchObject({ profileId: 2, isPromo: true, pipelineState: "released", releaseQueueId: 11 });
  });

  it("reads the database's 'pending' status as held, not awaiting download", () => {
    // Was: only "scheduled" was recognised, which the database never stores.
    const result = tuesday([profileA], [row({ profile_id: 1, status: "pending" })]);
    expect(result.programs[0].pipelineState).toBe("held");
    expect(result.programs[0].pipelineDetail).toMatch(/^releases at /);
  });

  it("counts a held file whose release time has passed as a late delivery", () => {
    // Unreachable before, because nothing was ever classed as held.
    const result = tuesday(
      [profileA],
      [row({ profile_id: 1, status: "pending", release_time: "2020-01-01T00:00:00.000Z" })]
    );
    expect(result.alerts.lateDeliveryCount).toBe(1);
  });

  it("lets the latest attempt win over an older, further-along one", () => {
    // Same rule as the week strip: a re-download that failed is the truth now.
    const result = tuesday(
      [profileA],
      [row({ id: 5, profile_id: 1, status: "released" }), row({ id: 9, profile_id: 1, status: "error", error_message: "boom" })]
    );
    expect(result.programs[0]).toMatchObject({ pipelineState: "error", releaseQueueId: 9, needsAttention: "retry" });
    expect(result.alerts.errorCount).toBe(1);
  });

  it("ignores cancelled rows", () => {
    const result = tuesday(
      [profileA],
      [row({ id: 5, profile_id: 1, status: "released" }), row({ id: 9, profile_id: 1, status: "cancelled" })]
    );
    expect(result.programs[0].pipelineState).toBe("released");
  });

  it("lists a file delivered for today even when its show is not scheduled today", () => {
    // A delivered file must never be invisible because the schedule disagrees.
    const result = tuesday([], [row({ id: 7, profile_id: 44, profile_name: "Nightwatch" })]);
    expect(result.programs).toHaveLength(1);
    expect(result.programs[0]).toMatchObject({ profileId: 44, profileName: "Nightwatch", airtime: null, pipelineState: "released" });
  });

  it("puts the Approve action on the promo line, not the program line", () => {
    const result = tuesday(
      [showWithPromo],
      [
        row({ id: 10, status: "released", is_promo: 0 }),
        row({ id: 11, status: "processed", is_promo: 1, tagging_state: "awaiting_verification" }),
      ]
    );
    expect(result.programs[0].needsAttention).toBeNull();
    expect(result.promos[0]).toMatchObject({ needsAttention: "verify", releaseQueueId: 11 });
  });

  it("ignores rows for other days", () => {
    const result = tuesday([profileA], [row({ profile_id: 1, parsed_airdate: "2026-04-29" })]);
    expect(result.programs[0].pipelineState).toBe("awaiting");
  });
});
