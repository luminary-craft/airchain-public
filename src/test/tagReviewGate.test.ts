/**
 * Tests for the automated tag review's wiring: storage, the auto-approve
 * gate in ProfileEngine, and the human outcome feeding back into history.
 *
 * The review rules themselves are covered in promoMixReview.test.ts. This file
 * proves the verdict actually changes what happens to a promo: before this
 * work, an auto-approve profile approved every mix regardless of how it went.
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

// Capture alert emails instead of sending them.
const sendProcessingErrorAlert = vi.fn().mockResolvedValue(undefined);
vi.mock("../main/services/emailService", () => ({
  getEmailService: () => ({ sendProcessingErrorAlert }),
}));

// Import AFTER the mocks so everything binds to them.
import { ProfileEngine } from "../main/engine/profile-engine";
import {
  recordTagReview,
  getReviewHistory,
  setTagReviewOutcomeForQueueRow,
  parseTagReview,
} from "../main/database/repositories/tagReviewRepo";
import { reviewTagMix, failedMixReport } from "../main/services/promoMixReview";
import type { TagMixReport } from "../shared/types";

const describeDb = canUseBetterSqlite3 ? describe : describe.skip;

/** A clean 30 s promo whose speech ends `beforeEof` seconds before the end. */
const cleanReport = (beforeEof = 10): TagMixReport => ({
  mixed: true,
  cueSource: "auto",
  engine: "whisper",
  speechEndSec: 30 - beforeEof,
  secondOpinionSec: null,
  insertionSec: 30 - beforeEof + 0.3,
  promoDurationSec: 30,
  tagDurationSec: 5,
  outputDurationSec: 30,
  promoMeanDb: -20,
  tagMeanDb: -18,
  outputMaxDb: -0.3,
  outputNearClipRatio: 0.00003,
});

const profileWith = (autoApprove: boolean) =>
  ({
    id: 1,
    name: "Test Show",
    promo: { enabled: true, tagMix: { enabled: true, autoApprove, detection: { method: "auto" } } },
  }) as any;

describeDb("automated tag review gate", () => {
  beforeEach(async () => {
    testDb = await setupTestDb();
    testDb
      .prepare("INSERT INTO profiles (name, active, config_json) VALUES (?, 1, '{}')")
      .run("Test Show");
    sendProcessingErrorAlert.mockClear();
  });

  afterEach(async () => {
    await teardownTestDb(testDb);
    testDb = undefined;
  });

  const reviewRow = (id: number) =>
    testDb.prepare("SELECT * FROM promo_tag_reviews WHERE id = ?").get(id) as any;

  describe("ProfileEngine", () => {
    it("auto-approves a mix that passes review", () => {
      const engine = new ProfileEngine() as any;
      const profile = profileWith(true);

      const ref = engine.reviewAndRecordTagMix(profile, "promo.wav", cleanReport());

      expect(ref.flagged).toBe(false);
      expect(engine.computePromoTaggingState(profile, true, ref.flagged)).toBe("approved");
      expect(reviewRow(ref.id).outcome).toBe("auto_approved");
      expect(sendProcessingErrorAlert).not.toHaveBeenCalled();
    });

    it("holds a flagged mix for a person even on an auto-approve profile", () => {
      const engine = new ProfileEngine() as any;
      const profile = profileWith(true);
      // The real-world case: the tag file was missing, so nothing was mixed.
      const report = failedMixReport("Tag file not found: \\\\server\\tags\\tag.wav");

      const ref = engine.reviewAndRecordTagMix(profile, "promo.wav", report);

      expect(ref.flagged).toBe(true);
      expect(engine.computePromoTaggingState(profile, true, ref.flagged)).toBe(
        "awaiting_verification"
      );
      const row = reviewRow(ref.id);
      expect(row.verdict).toBe("flag");
      expect(row.outcome).toBe("pending");
    });

    it("emails and logs activity when an auto-approve promo is held", () => {
      const engine = new ProfileEngine() as any;

      engine.reviewAndRecordTagMix(profileWith(true), "promo.wav", failedMixReport("Tag file not found"));

      // WHY this matters: nobody watches an auto-approve show, so a silent
      // hold would mean the promo simply never airs.
      expect(sendProcessingErrorAlert).toHaveBeenCalledTimes(1);
      expect(sendProcessingErrorAlert.mock.calls[0][2]).toMatch(/NOT auto-approved[\s\S]*Tag file not found/);
      expect(engine.getRecentActivity()[0].message).toMatch(/held for review/i);
    });

    it("does not email for profiles that are verified by hand anyway", () => {
      const engine = new ProfileEngine() as any;

      const ref = engine.reviewAndRecordTagMix(profileWith(false), "promo.wav", failedMixReport("x"));

      expect(ref.flagged).toBe(true);
      expect(sendProcessingErrorAlert).not.toHaveBeenCalled();
    });

    it("leaves a passing mix awaiting verification when auto-approve is off", () => {
      const engine = new ProfileEngine() as any;
      const profile = profileWith(false);

      const ref = engine.reviewAndRecordTagMix(profile, "promo.wav", cleanReport());

      expect(engine.computePromoTaggingState(profile, true, ref.flagged)).toBe(
        "awaiting_verification"
      );
      expect(reviewRow(ref.id).outcome).toBe("pending");
    });

    it("treats the promo as flagged if the review cannot be stored or run", () => {
      const engine = new ProfileEngine() as any;
      testDb.exec("DROP TABLE promo_tag_reviews");

      // Storage is gone: the in-memory verdict must still stand.
      const ref = engine.reviewAndRecordTagMix(profileWith(true), "promo.wav", failedMixReport("x"));

      expect(ref).toEqual({ id: null, flagged: true });
    });

    it("keeps manual-cue promos on their existing path", () => {
      const engine = new ProfileEngine() as any;
      const profile = profileWith(true);
      profile.promo.tagMix.detection.method = "manual";

      expect(engine.computePromoTaggingState(profile, true, true)).toBe("manual_pending");
      expect(engine.computePromoTaggingState(profile, false, true)).toBeNull();
    });
  });

  describe("cue history", () => {
    const store = (beforeEof: number, outcome: "auto_approved" | "pending") =>
      recordTagReview(1, "promo.wav", reviewTagMix(cleanReport(beforeEof)), outcome)!;

    /** Attach a review to a queued promo, as the engine does on enqueue. */
    const queueRowFor = (reviewId: number): number =>
      Number(
        testDb
          .prepare(
            `INSERT INTO release_queue (profile_id, file_path, release_time, status, is_promo, tagging_state, tag_review_id)
             VALUES (1, 'C:\\holding\\promo.wav', '2026-01-01T00:00:00.000Z', 'pending', 1, 'awaiting_verification', ?)`
          )
          .run(reviewId).lastInsertRowid
      );

    it("only counts promos that were accepted", () => {
      store(10, "auto_approved");
      const approvedId = store(11, "pending");
      const rejectedId = store(25, "pending");
      store(12, "pending"); // still waiting on a person

      setTagReviewOutcomeForQueueRow(queueRowFor(approvedId), "approved");
      setTagReviewOutcomeForQueueRow(queueRowFor(rejectedId), "rejected");

      // Newest first; the rejected cue (25) and the undecided one (12) are out.
      expect(getReviewHistory(1).cueBeforeEofSec).toEqual([11, 10]);
    });

    it("ignores fixed and fallback cues, which say nothing about where speech ends", () => {
      const fixed: TagMixReport = { ...cleanReport(), cueSource: "fixed", speechEndSec: null };
      recordTagReview(1, "promo.wav", reviewTagMix(fixed), "auto_approved");

      const history = getReviewHistory(1);
      expect(history.cueBeforeEofSec).toEqual([]);
      // ...but its length still counts toward the promo-length baseline.
      expect(history.promoDurationSec).toEqual([30]);
    });

    it("feeds an accepted baseline into the next review", () => {
      for (const beforeEof of [10, 9.5, 10.5, 10]) store(beforeEof, "auto_approved");

      // 22 s before the end, against a show that always ends ~10 s before.
      const review = reviewTagMix(cleanReport(22), getReviewHistory(1));

      expect(review.verdict).toBe("flag");
      expect(review.checks.find((c) => c.id === "cue_history")?.status).toBe("fail");
    });

    it("is a no-op for queue rows that have no review", () => {
      const id = Number(
        testDb
          .prepare(
            `INSERT INTO release_queue (profile_id, file_path, release_time, status, is_promo)
             VALUES (1, 'C:\\holding\\old.wav', '2026-01-01T00:00:00.000Z', 'pending', 1)`
          )
          .run().lastInsertRowid
      );
      expect(() => setTagReviewOutcomeForQueueRow(id, "approved")).not.toThrow();
    });
  });

  it("round-trips a stored review and survives corrupt JSON", () => {
    const id = recordTagReview(1, "promo.wav", reviewTagMix(failedMixReport("boom")), "pending")!;
    const parsed = parseTagReview(reviewRow(id).review_json);

    expect(parsed?.verdict).toBe("flag");
    expect(parsed?.checks[0].detail).toMatch(/boom/);
    expect(parseTagReview("{not json")).toBeNull();
    expect(parseTagReview(null)).toBeNull();
  });
});
