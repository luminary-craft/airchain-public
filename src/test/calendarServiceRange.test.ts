/**
 * Tests for the calendar service's date-range handling around weekend blocks.
 *
 * WHY: a "weekly" show delivers ONE file, dated one day of its block (usually
 * Saturday), that also covers the other day (Sunday). The service copies the
 * row onto every day of the block — but it used to load only rows dated inside
 * the requested range. Ask for a range starting on the Sunday (the To-Do week
 * strip does exactly that every Sunday; the Calendar page does whenever the
 * 1st is a Sunday) and Saturday's row was never loaded, so Sunday read
 * "no file yet" and then "Missed" for six shows that had in fact aired.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { setupTestDb, teardownTestDb, canUseBetterSqlite3 } from "./helpers/dbSetup";

// Holds the in-memory DB the mocked connection module hands out.
let testDb: any;

vi.mock("../main/database/connection", () => ({
  getConnection: () => testDb,
  closeConnection: vi.fn(),
  isStubDatabase: () => false,
  getDatabaseLoadError: () => null,
}));

// Import AFTER the mock so the service binds to it.
import { calendarService } from "../main/services/calendarService";

const describeDb = canUseBetterSqlite3 ? describe : describe.skip;

describeDb("calendarService date range and weekend blocks", () => {
  let weekendShowId: number;
  let dailyShowId: number;

  const insertRow = (profileId: number, airdate: string, status = "released", isPromo = 0) =>
    testDb
      .prepare(
        `INSERT INTO release_queue (profile_id, file_path, parsed_airdate, release_time, status, is_promo)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(profileId, `C:/holding/${profileId}-${airdate}.wav`, airdate, `${airdate}T11:00:00.000Z`, status, isPromo);

  beforeEach(async () => {
    testDb = await setupTestDb();
    // Inserted directly: the legacy createProfile() test helper does not store
    // the schedule, and the schedule is exactly what this file is about.
    const insertProfile = (name: string, frequency: string): number =>
      Number(
        testDb
          .prepare("INSERT INTO profiles (name, active, config_json) VALUES (?, 1, ?)")
          .run(
            name,
            JSON.stringify({
              schedule: {
                enabled: true,
                frequency,
                // Saturday ("6") and Sunday ("0").
                daySchedule: { "6": { airtime: "09:00" }, "0": { airtime: "09:00" } },
              },
            })
          ).lastInsertRowid
      );
    // One file covers both days of the block.
    weekendShowId = insertProfile("Weekend Show", "weekly");
    dailyShowId = insertProfile("Daily Show", "daily");
  });

  afterEach(async () => {
    await teardownTestDb(testDb);
  });

  it("shows a Saturday-dated weekend file on Sunday when the range starts on Sunday", async () => {
    // 2026-11-14 is a Saturday, 2026-11-15 a Sunday.
    insertRow(weekendShowId, "2026-11-14");

    const sunday = await calendarService.getProgramsForDate("2026-11-15");

    expect(sunday.map((p) => p.profileId)).toEqual([weekendShowId]);
    // The copy is labelled with the day it is shown on, not the filename's day.
    expect(sunday[0].airdate).toBe("2026-11-15");
  });

  it("shows it on the 1st when the block started in the previous month", async () => {
    // 2026-10-31 is a Saturday; 2026-11-01 a Sunday in the next month.
    insertRow(weekendShowId, "2026-10-31");

    const november = await calendarService.getCalendarData(undefined, "2026-11-01", "2026-11-30");

    expect(november.map((d) => d.date)).toEqual(["2026-11-01"]);
    expect(november[0].programs[0].profileId).toBe(weekendShowId);
  });

  it("never returns days outside the requested range", async () => {
    // The query reaches past the range to find block rows; none of that margin
    // may leak back to the caller.
    insertRow(weekendShowId, "2026-11-14");
    insertRow(dailyShowId, "2026-11-13");
    insertRow(dailyShowId, "2026-11-16");

    const sundayOnly = await calendarService.getCalendarData(undefined, "2026-11-15", "2026-11-15");

    expect(sundayOnly.map((d) => d.date)).toEqual(["2026-11-15"]);
    expect(sundayOnly[0].programs.map((p) => p.profileId)).toEqual([weekendShowId]);
  });

  it("does not spread a daily show's file onto neighbouring days", async () => {
    // Only "weekly" shows reuse one file across a block.
    insertRow(dailyShowId, "2026-11-14");

    expect(await calendarService.getProgramsForDate("2026-11-15")).toEqual([]);
    expect((await calendarService.getProgramsForDate("2026-11-14")).length).toBe(1);
  });

  it("carries the file path and tagging state for the Today card", async () => {
    insertRow(dailyShowId, "2026-11-14", "pending", 1);
    testDb.prepare(`UPDATE release_queue SET tagging_state = 'awaiting_verification'`).run();

    const [row] = await calendarService.getProgramsForDate("2026-11-14");

    // A held file is stored as "pending" and shown as "scheduled".
    expect(row.status).toBe("scheduled");
    expect(row.isPromo).toBe(true);
    expect(row.taggingState).toBe("awaiting_verification");
    expect(row.filePath).toBe(`C:/holding/${dailyShowId}-2026-11-14.wav`);
  });
});

// ── Files dated a day off from the day they air ────────────────────────────
// Two typical cases: Nightwatch's file is dated
// Sunday and airs Saturday; Tunes for Life Weekend's is dated Saturday and
// airs Sunday. Each sat on the wrong calendar day and read as "missed" on the
// day it aired.
describeDb("calendarService file-date shift", () => {
  const insertShow = (name: string, schedule: Record<string, unknown>): number =>
    Number(
      testDb
        .prepare("INSERT INTO profiles (name, active, config_json) VALUES (?, 1, ?)")
        .run(name, JSON.stringify({ schedule: { enabled: true, ...schedule } })).lastInsertRowid
    );

  const insertRow = (profileId: number, airdate: string) =>
    testDb
      .prepare(
        `INSERT INTO release_queue (profile_id, file_path, parsed_airdate, release_time, status, is_promo)
         VALUES (?, ?, ?, ?, 'released', 0)`
      )
      .run(profileId, `C:/holding/${profileId}-${airdate}.wav`, airdate, `${airdate}T11:00:00.000Z`);

  beforeEach(async () => {
    testDb = await setupTestDb();
  });

  afterEach(async () => {
    await teardownTestDb(testDb);
  });

  it("shows a Sunday-dated file on the Saturday it airs (shift -1)", async () => {
    // Nightwatch: airs Saturday only, one file a week, dated the day after.
    const id = insertShow("Nightwatch", {
      frequency: "weekly",
      daySchedule: { "6": { airtime: "10:30" } },
      fileDateShiftDays: -1,
    });
    insertRow(id, "2026-11-22"); // a Sunday

    const saturday = await calendarService.getProgramsForDate("2026-11-21");
    const sunday = await calendarService.getProgramsForDate("2026-11-22");

    expect(saturday.map((p) => p.profileId)).toEqual([id]);
    // No leftover "off-schedule" entry on the file's own date.
    expect(sunday).toEqual([]);
  });

  it("shows a Saturday-dated file on the Sunday it airs (shift +1)", async () => {
    // Tunes for Life Weekend: airs Sunday only, dated the day before.
    const id = insertShow("Tunes for Life Weekend", {
      frequency: "daily",
      daySchedule: { "0": { airtime: "15:00" } },
      fileDateShiftDays: 1,
    });
    insertRow(id, "2026-11-21"); // a Saturday

    expect((await calendarService.getProgramsForDate("2026-11-22")).map((p) => p.profileId)).toEqual([id]);
    expect(await calendarService.getProgramsForDate("2026-11-21")).toEqual([]);
  });

  it("finds a shifted file whose own date falls just outside the requested range", async () => {
    // Asking for Saturday alone must still find the file dated Sunday.
    const id = insertShow("Nightwatch", {
      frequency: "weekly",
      daySchedule: { "6": { airtime: "10:30" } },
      fileDateShiftDays: -1,
    });
    insertRow(id, "2026-11-01"); // Sunday the 1st; airs Saturday Oct 31

    const october = await calendarService.getCalendarData(undefined, "2026-10-01", "2026-10-31");

    expect(october.map((d) => d.date)).toEqual(["2026-10-31"]);
  });

  it("ignores a nonsense shift rather than misplacing the file", async () => {
    const id = insertShow("Odd", {
      frequency: "daily",
      daySchedule: { "6": { airtime: "09:00" } },
      fileDateShiftDays: "tomorrow",
    });
    insertRow(id, "2026-11-21");

    expect((await calendarService.getProgramsForDate("2026-11-21")).length).toBe(1);
  });
});
