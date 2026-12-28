/**
 * Tests for MissionControl's activity grouping ("merge per show + type").
 *
 * Guards the behavior the operator asked for: repetitive hourly downloads for
 * one show collapse into a single counted row, while distinct events and all
 * warnings/errors stay individually visible.
 */
import { describe, it, expect } from "vitest";
import {
  groupActivityEvents,
  groupLabel,
} from "../renderer/components/missionControl/groupActivity";
import type { ActivityEvent } from "../shared/types";

const ev = (over: Partial<ActivityEvent>): ActivityEvent => ({
  at: "2026-06-30T09:00:00.000Z",
  level: "info",
  category: "download",
  profileId: 1,
  profileName: "News",
  message: 'Downloaded 1 file for "News"',
  ...over,
});

describe("groupActivityEvents", () => {
  it("returns an empty array for no events", () => {
    expect(groupActivityEvents([])).toEqual([]);
  });

  it("merges repeated same-category events for one profile into a single group", () => {
    const events = [
      ev({ at: "2026-06-30T09:00:00.000Z" }),
      ev({ at: "2026-06-30T10:00:00.000Z" }),
      ev({ at: "2026-06-30T11:00:00.000Z" }),
    ];
    const groups = groupActivityEvents(events);
    expect(groups).toHaveLength(1);
    expect(groups[0].count).toBe(3);
    // latest = 11:00, first = 09:00 regardless of input order
    expect(groups[0].latestAt).toBe("2026-06-30T11:00:00.000Z");
    expect(groups[0].firstAt).toBe("2026-06-30T09:00:00.000Z");
  });

  it("computes latest/first correctly when input is not pre-sorted", () => {
    const events = [
      ev({ at: "2026-06-30T10:00:00.000Z" }),
      ev({ at: "2026-06-30T09:00:00.000Z" }),
      ev({ at: "2026-06-30T11:00:00.000Z" }),
    ];
    const [g] = groupActivityEvents(events);
    expect(g.latestAt).toBe("2026-06-30T11:00:00.000Z");
    expect(g.firstAt).toBe("2026-06-30T09:00:00.000Z");
  });

  it("keeps different profiles in separate groups", () => {
    const events = [
      ev({ profileId: 1, profileName: "News" }),
      ev({ profileId: 2, profileName: "Morning Show" }),
    ];
    expect(groupActivityEvents(events)).toHaveLength(2);
  });

  it("keeps different categories for the same profile separate", () => {
    const events = [
      ev({ category: "download" }),
      ev({ category: "process" }),
    ];
    expect(groupActivityEvents(events)).toHaveLength(2);
  });

  it("never merges errors or warnings, even for the same profile+category", () => {
    const events = [
      ev({ level: "error", category: "error", message: "boom 1" }),
      ev({ level: "error", category: "error", message: "boom 2" }),
      ev({ level: "warn", category: "download", message: "slow" }),
    ];
    // 3 distinct rows — problems must never hide behind a count.
    expect(groupActivityEvents(events)).toHaveLength(3);
  });

  it("sorts groups newest-first by their latest event", () => {
    const events = [
      ev({ profileId: 1, profileName: "News", at: "2026-06-30T09:00:00.000Z" }),
      ev({ profileId: 2, profileName: "Later", at: "2026-06-30T12:00:00.000Z" }),
    ];
    const groups = groupActivityEvents(events);
    expect(groups[0].profileName).toBe("Later");
  });
});

describe("groupLabel", () => {
  it("shows the raw message for a single event", () => {
    const [g] = groupActivityEvents([ev({ message: "Downloaded 1 file" })]);
    expect(groupLabel(g)).toBe("Downloaded 1 file");
  });

  it("shows a compact verb + count for a merged group", () => {
    const [g] = groupActivityEvents([
      ev({ at: "2026-06-30T09:00:00.000Z" }),
      ev({ at: "2026-06-30T10:00:00.000Z" }),
    ]);
    expect(groupLabel(g)).toBe("Downloaded ×2");
  });
});
