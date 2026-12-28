/**
 * Tests for ProfileEngine.getProfileActivityStatus().
 *
 * This method snapshots existing internal state — watcher map, poller
 * registrations, in-flight job state machine, release_queue rows — into a
 * per-profile array consumed by MissionControl's activity grid.
 *
 * The test fixtures avoid `engine.start()` because that path spins up
 * chokidar watchers, opens SQLite via loadHistoryBatch, and validates the
 * full IShowProfile shape — none of which is needed to exercise the
 * snapshot logic. We instead call the method on a freshly-constructed
 * ProfileEngine (which has empty internal Maps, no DB load, no fs touches)
 * and use `(engine as any).profiles.set(...)` to inject a profile into the
 * internal Map. This is a deliberate test seam: the snapshot reads but
 * never mutates that Map, so direct injection is safe.
 *
 * Branches that depend on watcher/poller state machinery or release_queue
 * rows fall back to the "idle" default when those internals are empty,
 * which is exactly what we want for a unit test. End-to-end coverage of
 * those branches is part of the manual verification step in Task 15.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { ProfileEngine } from "../main/engine/profile-engine";
import type { IShowProfile } from "../shared/types";

const makeProfile = (id: number, name: string): IShowProfile => ({
  id,
  name,
  active: true,
} as unknown as IShowProfile);

const seedProfile = (engine: ProfileEngine, profile: IShowProfile): void => {
  // Test seam: directly populate the engine's internal profiles Map without
  // calling addProfile() or start(), which would touch chokidar/SQLite.
  (engine as unknown as { profiles: Map<number, IShowProfile> })
    .profiles.set(profile.id, profile);
};

describe("ProfileEngine.getProfileActivityStatus", () => {
  let engine: ProfileEngine;

  beforeEach(() => {
    engine = new ProfileEngine();
  });

  it("returns an empty array when no profiles are loaded", () => {
    expect(engine.getProfileActivityStatus()).toEqual([]);
  });

  it("returns 'paused' state for all loaded profiles when engine is paused", () => {
    seedProfile(engine, makeProfile(1, "Profile A"));
    seedProfile(engine, makeProfile(2, "Profile B"));
    engine.pause();
    const result = engine.getProfileActivityStatus();
    expect(result).toHaveLength(2);
    expect(result.every((r) => r.state === "paused")).toBe(true);
    expect(result[0].detail).toBe("engine paused");
  });

  it("returns 'idle' for a loaded profile when nothing else applies", () => {
    seedProfile(engine, makeProfile(1, "Idle Profile"));
    const result = engine.getProfileActivityStatus();
    const entry = result.find((r) => r.profileId === 1);
    expect(entry).toBeDefined();
    // No watcher attached, no poller, not paused → idle baseline.
    expect(entry!.state).toBe("idle");
  });

  it("skips inactive profiles", () => {
    const inactive = { ...makeProfile(1, "Inactive"), active: false } as IShowProfile;
    seedProfile(engine, inactive);
    expect(engine.getProfileActivityStatus()).toEqual([]);
  });
});
