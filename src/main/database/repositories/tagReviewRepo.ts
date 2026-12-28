/**
 * Tag Review Repository — persistence for automated promo tag-mix reviews.
 *
 * Every function here is best-effort and never throws. WHY: the review is a
 * safety net around promo processing, and a database hiccup in the safety net
 * must not stop a promo being processed. Failures are logged and the caller
 * carries on with whatever verdict it already computed in memory.
 */
import type { TagReview } from "../../../shared/types";
import type { TagReviewHistory } from "../../services/promoMixReview";
import { getConnection } from "../connection";

/** What finally happened to a reviewed promo. */
export type TagReviewOutcome =
  | "auto_approved"
  | "pending"
  | "approved"
  | "rejected"
  /** The operator took the promo out before it was released. */
  | "removed"
  /** A newer copy of the same promo took its place before anyone judged it. */
  | "replaced";

/**
 * Seconds between end of speech and end of file, or null when the cue was not
 * detected (fixed/manual/fallback cues say nothing about where speech ends).
 */
const cueBeforeEof = (review: TagReview): number | null => {
  const { cueSource, speechEndSec, promoDurationSec } = review.report;
  if (cueSource !== "auto" || speechEndSec == null || promoDurationSec == null) return null;
  return promoDurationSec - speechEndSec;
};

/**
 * Stores one review.
 *
 * @param profileId - the parent show profile
 * @param filename - promo file the review is about (for the audit trail)
 * @param review - the automated review result
 * @param outcome - initial outcome: "auto_approved" or "pending"
 * @returns the new row id, or null if it could not be stored
 */
export const recordTagReview = (
  profileId: number,
  filename: string,
  review: TagReview,
  outcome: TagReviewOutcome
): number | null => {
  try {
    const result = getConnection()
      .prepare(
        `INSERT INTO promo_tag_reviews
           (profile_id, filename, verdict, outcome, cue_source,
            cue_before_eof_sec, promo_duration_sec, review_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        profileId,
        filename,
        review.verdict,
        outcome,
        review.report.cueSource,
        cueBeforeEof(review),
        review.report.promoDurationSec,
        JSON.stringify(review)
      );
    return Number(result.lastInsertRowid);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[TagReviewRepo] Failed to store tag review:", err);
    return null;
  }
};

/**
 * What this show's recent accepted promos looked like — the baseline for the
 * review's cue-history and promo-length checks.
 *
 * Only promos that were actually accepted count: ones that passed review on
 * auto-approve, or that a person approved. Rejected and still-pending promos
 * are excluded so a wrong cue never teaches the review that wrong is normal.
 *
 * @param limit - how many recent accepted promos to consider
 * @returns newest-first lists; empty lists (never an error) when unavailable
 */
export const getReviewHistory = (profileId: number, limit = 10): TagReviewHistory => {
  try {
    const rows = getConnection()
      .prepare(
        `SELECT cue_source, cue_before_eof_sec, promo_duration_sec FROM promo_tag_reviews
         WHERE profile_id = ?
           AND outcome IN ('auto_approved', 'approved')
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(profileId, limit) as Array<{
      cue_source: string;
      cue_before_eof_sec: number | null;
      promo_duration_sec: number | null;
    }>;
    return {
      // Only detected cues say where speech ends; fixed/manual ones do not.
      cueBeforeEofSec: rows
        .filter((r) => r.cue_source === "auto" && r.cue_before_eof_sec != null)
        .map((r) => r.cue_before_eof_sec as number),
      promoDurationSec: rows
        .filter((r) => r.promo_duration_sec != null)
        .map((r) => r.promo_duration_sec as number),
    };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[TagReviewRepo] Failed to load review history:", err);
    return { cueBeforeEofSec: [], promoDurationSec: [] };
  }
};

/**
 * Records the human decision for the review attached to a queued promo.
 * No-op when the queue row has no review (older rows, manual-cue promos).
 *
 * @param releaseQueueId - the release_queue row the operator acted on
 * @param outcome - "approved" or "rejected"
 */
export const setTagReviewOutcomeForQueueRow = (
  releaseQueueId: number,
  outcome: Extract<TagReviewOutcome, "approved" | "rejected">
): void => {
  try {
    getConnection()
      .prepare(
        `UPDATE promo_tag_reviews SET outcome = ?
         WHERE id = (SELECT tag_review_id FROM release_queue WHERE id = ?)`
      )
      .run(outcome, releaseQueueId);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[TagReviewRepo] Failed to update tag review outcome:", err);
  }
};

/**
 * Parses a stored review_json. Returns null on missing or corrupt data so the
 * To-Do page simply shows no review detail rather than failing to load.
 */
export const parseTagReview = (reviewJson: string | null | undefined): TagReview | null => {
  if (!reviewJson) return null;
  try {
    const parsed = JSON.parse(reviewJson) as TagReview;
    return parsed && Array.isArray(parsed.checks) ? parsed : null;
  } catch {
    return null;
  }
};

/** One automated tag check, as the History page lists it. */
export interface TagReviewListItem {
  id: number;
  profileId: number;
  profileName: string;
  filename: string;
  /** The check's verdict: "pass" or "flag". */
  verdict: string;
  /** What finally happened: auto_approved, pending, approved or rejected. */
  outcome: string;
  cueSource: string | null;
  /** UTC timestamp the check ran. */
  createdAt: string;
  /** Why the check flagged it; empty when it passed. */
  flags: string[];
  /** Where the tag was placed, in seconds; null when unknown. */
  insertionSec: number | null;
  /** Last words speech recognition heard, when it listened. */
  lastWords: string | null;
}

/**
 * Lists recent tag checks, newest first, for the History page.
 *
 * Best-effort like the rest of this file: a failure returns an empty list and
 * is logged, because a history view must never take the app down.
 *
 * WHY LEFT JOIN: a check can outlive its show being deleted. It is still part
 * of the record, so it is listed under a placeholder name instead of vanishing.
 *
 * @param limit - Most rows to return (1-1000; anything else becomes 200).
 */
export const listTagReviews = (limit = 200): TagReviewListItem[] => {
  const safeLimit = Number.isInteger(limit) && limit > 0 && limit <= 1000 ? limit : 200;
  try {
    const rows = getConnection()
      .prepare(
        `SELECT r.id, r.profile_id, r.filename, r.verdict, r.outcome, r.cue_source,
                r.created_at, r.review_json, p.name AS profile_name
         FROM promo_tag_reviews r
         LEFT JOIN profiles p ON p.id = r.profile_id
         ORDER BY r.id DESC
         LIMIT ?`
      )
      .all(safeLimit) as Array<{
      id: number;
      profile_id: number;
      filename: string;
      verdict: string;
      outcome: string;
      cue_source: string | null;
      created_at: string;
      review_json: string | null;
      profile_name: string | null;
    }>;

    return rows.map((row) => {
      const review = parseTagReview(row.review_json);
      return {
        id: row.id,
        profileId: row.profile_id,
        profileName: row.profile_name ?? "(deleted show)",
        filename: row.filename,
        verdict: row.verdict,
        outcome: row.outcome,
        cueSource: row.cue_source,
        // SQLite's datetime('now') is UTC without a zone marker; add one so
        // the renderer does not read it as local time.
        createdAt: /Z$|[+-]\d\d:\d\d$/.test(row.created_at) ? row.created_at : `${row.created_at.replace(" ", "T")}Z`,
        flags: review ? review.checks.filter((c) => c.status === "fail").map((c) => c.detail) : [],
        insertionSec: review?.report.insertionSec ?? null,
        lastWords: review?.report.secondOpinionWords ?? null,
      };
    });
  } catch (err) {
    console.error("[TagReviewRepo] Could not list tag reviews:", err);
    return [];
  }
};
