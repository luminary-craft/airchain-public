/**
 * Regression tests for loadScheduledMainAirdates().
 *
 * Guards the "Music To You never arrives" bug: a promo already queued for an
 * airdate must NOT be counted as a scheduled MAIN-show airdate, otherwise the
 * FTP poller skips downloading the main show for that day and the calendar
 * reports "file never arrived" even though the file is on the FTP.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type Database from "better-sqlite3";
import { setupTestDb, teardownTestDb, canUseBetterSqlite3 } from "./helpers/dbSetup";
import { createProfile } from "../main/database/profileRepository";
import { createMockProfile } from "./helpers/testUtils";
import { loadScheduledMainAirdates } from "../main/database/repositories/releaseQueueRepo";

const describeDb = canUseBetterSqlite3 ? describe : describe.skip;

describeDb("loadScheduledMainAirdates", () => {
  let db: Database.Database;
  let profileId: number;

  const insertQueueRow = (opts: {
    airdate: string;
    isPromo: boolean;
    status?: string;
  }) => {
    db.prepare(
      `INSERT INTO release_queue (profile_id, file_path, parsed_airdate, release_time, status, is_promo)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      profileId,
      `C:/holding/${opts.airdate}${opts.isPromo ? "-promo" : ""}.wav`,
      opts.airdate,
      `${opts.airdate}T05:00:00.000Z`,
      opts.status ?? "released",
      opts.isPromo ? 1 : 0
    );
  };

  beforeEach(async () => {
    db = await setupTestDb();
    profileId = Number(createProfile(db, createMockProfile({ name: "Music To You" })));
  });

  afterEach(async () => {
    await teardownTestDb(db);
  });

  it("includes airdates that have a main-show row", () => {
    insertQueueRow({ airdate: "2026-07-21", isPromo: false });

    const set = loadScheduledMainAirdates(db, profileId);

    expect(set.has("2026-07-21")).toBe(true);
  });

  it("does NOT count a promo-only airdate as a scheduled main airdate", () => {
    // The exact Music To You scenario: promos for the week were downloaded and
    // queued first; no main row exists for these dates yet.
    insertQueueRow({ airdate: "2026-07-21", isPromo: true });
    insertQueueRow({ airdate: "2026-07-22", isPromo: true });

    const set = loadScheduledMainAirdates(db, profileId);

    expect(set.has("2026-07-21")).toBe(false);
    expect(set.has("2026-07-22")).toBe(false);
    expect(set.size).toBe(0);
  });

  it("counts the main airdate even when a promo shares the same day", () => {
    insertQueueRow({ airdate: "2026-07-21", isPromo: true });
    insertQueueRow({ airdate: "2026-07-21", isPromo: false });

    const set = loadScheduledMainAirdates(db, profileId);

    expect(set.has("2026-07-21")).toBe(true);
    expect(set.size).toBe(1);
  });

  it("ignores error and cancelled rows so they don't block re-download", () => {
    insertQueueRow({ airdate: "2026-07-21", isPromo: false, status: "error" });
    insertQueueRow({ airdate: "2026-07-22", isPromo: false, status: "cancelled" });

    const set = loadScheduledMainAirdates(db, profileId);

    expect(set.size).toBe(0);
  });

  it("scopes results to the given profile", () => {
    const otherProfileId = Number(
      createProfile(db, createMockProfile({ name: "Other Show" }))
    );
    db.prepare(
      `INSERT INTO release_queue (profile_id, file_path, parsed_airdate, release_time, status, is_promo)
       VALUES (?, ?, ?, ?, ?, 0)`
    ).run(otherProfileId, "C:/holding/other.wav", "2026-07-21", "2026-07-21T05:00:00.000Z", "released");

    const set = loadScheduledMainAirdates(db, profileId);

    expect(set.size).toBe(0);
  });
});
