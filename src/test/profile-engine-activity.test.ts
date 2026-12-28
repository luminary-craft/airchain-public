/**
 * Tests for the activity ring buffer on ProfileEngine.
 *
 * The ring buffer caps at 50 events with newest-first order; it backs
 * the engine:getRecentActivity IPC consumed by MissionControl's ticker.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { ProfileEngine } from "../main/engine/profile-engine";
import type { ActivityEvent } from "../shared/types";

describe("ProfileEngine activity ring buffer", () => {
  let engine: ProfileEngine;

  beforeEach(() => {
    engine = new ProfileEngine();
  });

  it("returns an empty array when no events have been pushed", () => {
    expect(engine.getRecentActivity()).toEqual([]);
  });

  it("returns events newest-first", () => {
    const e1: ActivityEvent = {
      at: "2026-04-30T14:00:00.000Z",
      level: "info",
      category: "poll",
      message: "first",
    };
    const e2: ActivityEvent = {
      at: "2026-04-30T14:00:01.000Z",
      level: "info",
      category: "download",
      message: "second",
    };
    engine.pushActivity(e1);
    engine.pushActivity(e2);
    const result = engine.getRecentActivity();
    expect(result.map((e) => e.message)).toEqual(["second", "first"]);
  });

  it("evicts oldest when more than 50 events pushed", () => {
    for (let i = 0; i < 55; i++) {
      engine.pushActivity({
        at: new Date(2026, 3, 30, 14, 0, i).toISOString(),
        level: "info",
        category: "poll",
        message: `event-${i}`,
      });
    }
    const result = engine.getRecentActivity();
    expect(result).toHaveLength(50);
    expect(result[0].message).toBe("event-54");
    expect(result[49].message).toBe("event-5");
  });
});
