/**
 * Tests for listTagReviews() — the History page's record of automated promo
 * tag checks.
 *
 * The page is where an operator decides whether a show can be trusted with
 * auto-approve, so what it lists has to be complete and honest: newest first,
 * the reasons a mix was flagged, and nothing dropped when data is odd.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { setupTestDb, teardownTestDb, canUseBetterSqlite3 } from "./helpers/dbSetup";

let testDb: any;

vi.mock("../main/database/connection", () => ({
  getConnection: () => testDb,
  closeConnection: vi.fn(),
  isStubDatabase: () => false,
  getDatabaseLoadError: () => null,
}));

import { listTagReviews } from "../main/database/repositories/tagReviewRepo";

const describeDb = canUseBetterSqlite3 ? describe : describe.skip;

describeDb("listTagReviews", () => {
  let showId: number;

  const insertReview = (opts: {
    profileId?: number;
    filename?: string;
    verdict?: string;
    outcome?: string;
    reviewJson?: string;
  }) =>
    Number(
      testDb
        .prepare(
          `INSERT INTO promo_tag_reviews (profile_id, filename, verdict, outcome, cue_source, review_json)
           VALUES (?, ?, ?, ?, 'auto', ?)`
        )
        .run(
          opts.profileId ?? showId,
          opts.filename ?? "Promo_112026.wav",
          opts.verdict ?? "pass",
          opts.outcome ?? "approved",
          // The column is NOT NULL; "{}" is the emptiest thing that can be stored.
          opts.reviewJson ?? "{}"
        ).lastInsertRowid
    );

  /** A stored review with one failed and one passed check. */
  const flaggedJson = JSON.stringify({
    verdict: "flag",
    reviewedAt: "2026-11-20T14:00:00.000Z",
    checks: [
      { id: "speech_after_cue", status: "fail", detail: "Host still speaking 2.8s after the tag starts." },
      { id: "levels", status: "pass", detail: "Levels are fine." },
    ],
    report: { mixed: true, cueSource: "auto", insertionSec: 21.4, secondOpinionWords: "on the next Music to You" },
  });

  beforeEach(async () => {
    testDb = await setupTestDb();
    showId = Number(
      testDb.prepare("INSERT INTO profiles (name, active, config_json) VALUES ('Music To You', 1, '{}')").run()
        .lastInsertRowid
    );
  });

  afterEach(async () => {
    await teardownTestDb(testDb);
  });

  it("lists newest first, with the show's name", () => {
    const first = insertReview({ filename: "a.wav" });
    const second = insertReview({ filename: "b.wav" });

    const list = listTagReviews();

    expect(list.map((r) => r.id)).toEqual([second, first]);
    expect(list[0]).toMatchObject({ profileName: "Music To You", filename: "b.wav", verdict: "pass", outcome: "approved" });
  });

  it("gives the reasons a mix was flagged, and only the failed checks", () => {
    insertReview({ verdict: "flag", outcome: "pending", reviewJson: flaggedJson });

    const [row] = listTagReviews();

    expect(row.flags).toEqual(["Host still speaking 2.8s after the tag starts."]);
    expect(row.insertionSec).toBe(21.4);
    expect(row.lastWords).toBe("on the next Music to You");
  });

  it("still lists a review whose stored detail is empty or unreadable", () => {
    // Dropping the row would hide a real decision from the record.
    insertReview({ reviewJson: "{}" });
    insertReview({ reviewJson: "{not json" });

    const list = listTagReviews();

    expect(list).toHaveLength(2);
    for (const row of list) {
      expect(row.flags).toEqual([]);
      expect(row.insertionSec).toBeNull();
      expect(row.lastWords).toBeNull();
    }
  });

  it("marks the stored UTC time as UTC so it is not read as local time", () => {
    insertReview({});
    const [row] = listTagReviews();
    expect(row.createdAt).toMatch(/Z$/);
    expect(Number.isNaN(new Date(row.createdAt).getTime())).toBe(false);
  });

  it("honours the limit, and falls back to a sane one for nonsense", () => {
    for (let i = 0; i < 5; i++) insertReview({ filename: `p${i}.wav` });
    expect(listTagReviews(2)).toHaveLength(2);
    expect(listTagReviews(-1)).toHaveLength(5);
    expect(listTagReviews(Number.NaN)).toHaveLength(5);
  });
});
