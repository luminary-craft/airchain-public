import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { canUseBetterSqlite3, setupTestDb, teardownTestDb } from "./helpers/dbSetup";
import {
  insertDelivery,
  getLatestDelivery,
} from "../main/database/repositories/weatherDeliveryRepo";

// WHY the skip guard: dev better-sqlite3 is rebuilt for Electron's ABI and can
// fail to load under Node/vitest; dbSetup probes it (falling back to the
// better-sqlite3-node npm alias) and tests skip cleanly when neither loads.
const describeDb = canUseBetterSqlite3 ? describe : describe.skip;

// setupTestDb runs ALL migrations (including 015) against an in-memory DB —
// no hand-loading of the migration file needed.
let db: any;
beforeEach(async () => { db = await setupTestDb(); });
afterEach(async () => { await teardownTestDb(db); });

describeDb("weatherDeliveryRepo", () => {
  it("inserts and reads back the latest delivery for a daypart", () => {
    insertDelivery(db, {
      daypartKey: "midday",
      daypartDate: "2026-07-15",
      scriptText: "Here's the forecast…",
      deliveredPath: "X:/automation/WX_20260715_midday.wav",
      durationSeconds: 27.4,
    });
    const row = getLatestDelivery(db, "midday", "2026-07-15");
    expect(row?.deliveredPath).toContain("WX_20260715_midday.wav");
    expect(row?.durationSeconds).toBeCloseTo(27.4);
  });

  it("returns null when the daypart has no delivery", () => {
    expect(getLatestDelivery(db, "early", "2026-07-15")).toBeNull();
  });

  it("queries by COVERED date, not recorded date (Friday weekend set)", () => {
    // Recorded Friday, covers Saturday — status for Saturday must find it.
    insertDelivery(db, {
      daypartKey: "sat-early",
      daypartDate: "2026-07-18",
      scriptText: "s",
      deliveredPath: "p",
      durationSeconds: null,
    });
    expect(getLatestDelivery(db, "sat-early", "2026-07-18")).not.toBeNull();
    expect(getLatestDelivery(db, "sat-early", "2026-07-17")).toBeNull();
  });

  it("returns the most recent when a daypart was re-recorded", () => {
    insertDelivery(db, { daypartKey: "midday", daypartDate: "2026-07-15", scriptText: "first", deliveredPath: "a", durationSeconds: 1 });
    insertDelivery(db, { daypartKey: "midday", daypartDate: "2026-07-15", scriptText: "second", deliveredPath: "b", durationSeconds: 2 });
    expect(getLatestDelivery(db, "midday", "2026-07-15")?.scriptText).toBe("second");
  });
});
