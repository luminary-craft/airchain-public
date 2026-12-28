/**
 * Tests for approveUnflaggedPromos() — what happens to a show's waiting promos
 * when the operator switches it to auto-approve from the To Do page.
 *
 * The rule under test: approve what the automatic check passed, leave what it
 * flagged. Auto-approve itself never releases a flagged mix, so the switch
 * must not be more lenient than the mode it turns on.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type Database from "better-sqlite3";
import { setupTestDb, teardownTestDb, canUseBetterSqlite3 } from "./helpers/dbSetup";
import { approveUnflaggedPromos } from "../main/database/repositories/releaseQueueRepo";

const describeDb = canUseBetterSqlite3 ? describe : describe.skip;

describeDb("approveUnflaggedPromos", () => {
  let db: Database.Database;
  let showId: number;
  let otherShowId: number;

  const insertShow = (name: string): number =>
    Number(db.prepare("INSERT INTO profiles (name, active, config_json) VALUES (?, 1, '{}')").run(name).lastInsertRowid);

  /** A queued promo, optionally with an automatic check attached. */
  const insertPromo = (opts: {
    profileId?: number;
    taggingState?: string;
    status?: string;
    isPromo?: number;
    verdict?: "pass" | "flag" | null;
  }): { queueId: number; reviewId: number | null } => {
    const profileId = opts.profileId ?? showId;
    let reviewId: number | null = null;
    if (opts.verdict) {
      reviewId = Number(
        db
          .prepare(
            `INSERT INTO promo_tag_reviews (profile_id, filename, verdict, outcome, cue_source, review_json)
             VALUES (?, 'p.wav', ?, 'pending', 'auto', '{}')`
          )
          .run(profileId, opts.verdict).lastInsertRowid
      );
    }
    const queueId = Number(
      db
        .prepare(
          `INSERT INTO release_queue
             (profile_id, file_path, parsed_airdate, release_time, status, is_promo,
              tagging_state, original_file_path, tag_review_id)
           VALUES (?, 'C:/holding/p.wav', '2026-11-29', '2026-11-28T06:00:00.000Z', ?, ?, ?, 'C:/holding/p.original.wav', ?)`
        )
        .run(profileId, opts.status ?? "pending", opts.isPromo ?? 1, opts.taggingState ?? "awaiting_verification", reviewId)
        .lastInsertRowid
    );
    return { queueId, reviewId };
  };

  const stateOf = (queueId: number) =>
    db.prepare("SELECT tagging_state, original_file_path FROM release_queue WHERE id = ?").get(queueId) as {
      tagging_state: string;
      original_file_path: string | null;
    };
  const outcomeOf = (reviewId: number) =>
    (db.prepare("SELECT outcome FROM promo_tag_reviews WHERE id = ?").get(reviewId) as { outcome: string }).outcome;

  beforeEach(async () => {
    db = await setupTestDb();
    showId = insertShow("Music To You");
    otherShowId = insertShow("Midday Point");
  });

  afterEach(async () => {
    await teardownTestDb(db);
  });

  it("approves waiting promos the check passed, and returns their pre-mix copies", () => {
    const passed = insertPromo({ verdict: "pass" });

    const result = approveUnflaggedPromos(db, showId);

    expect(result).toEqual({
      approved: [{ id: passed.queueId, originalFilePath: "C:/holding/p.original.wav" }],
      leftFlagged: 0,
    });
    expect(stateOf(passed.queueId)).toEqual({ tagging_state: "approved", original_file_path: null });
  });

  it("leaves promos the check flagged exactly as they were", () => {
    // Auto-approve itself holds a flagged mix for a person. So must this.
    const flagged = insertPromo({ verdict: "flag" });

    const result = approveUnflaggedPromos(db, showId);

    expect(result).toEqual({ approved: [], leftFlagged: 1 });
    expect(stateOf(flagged.queueId).tagging_state).toBe("awaiting_verification");
    expect(outcomeOf(flagged.reviewId!)).toBe("pending");
  });

  it("records them as auto-approved, not operator-approved: nobody listened", () => {
    const passed = insertPromo({ verdict: "pass" });
    approveUnflaggedPromos(db, showId);
    expect(outcomeOf(passed.reviewId!)).toBe("auto_approved");
  });

  it("approves a waiting promo that has no check on record", () => {
    // Mixed before the automatic check existed: there is nothing saying it
    // is wrong, and the operator has just vouched for the show's tagging.
    const unchecked = insertPromo({ verdict: null });
    expect(approveUnflaggedPromos(db, showId).approved.map((a) => a.id)).toEqual([unchecked.queueId]);
  });

  it("touches only this show, only promos, and only ones waiting for verification", () => {
    const otherShow = insertPromo({ profileId: otherShowId, verdict: "pass" });
    const needsCue = insertPromo({ taggingState: "manual_pending" });
    const alreadyReleased = insertPromo({ status: "released", verdict: "pass" });
    const program = insertPromo({ isPromo: 0, verdict: "pass" });

    const result = approveUnflaggedPromos(db, showId);

    expect(result.approved).toEqual([]);
    expect(stateOf(otherShow.queueId).tagging_state).toBe("awaiting_verification");
    expect(stateOf(needsCue.queueId).tagging_state).toBe("manual_pending");
    expect(stateOf(alreadyReleased.queueId).tagging_state).toBe("awaiting_verification");
    expect(stateOf(program.queueId).tagging_state).toBe("awaiting_verification");
  });

  it("handles a mix of passed and flagged, and a show with nothing waiting", () => {
    const a = insertPromo({ verdict: "pass" });
    insertPromo({ verdict: "flag" });
    const c = insertPromo({ verdict: "pass" });

    const result = approveUnflaggedPromos(db, showId);

    expect(result.approved.map((x) => x.id).sort()).toEqual([a.queueId, c.queueId].sort());
    expect(result.leftFlagged).toBe(1);
    expect(approveUnflaggedPromos(db, otherShowId)).toEqual({ approved: [], leftFlagged: 0 });
  });
});
