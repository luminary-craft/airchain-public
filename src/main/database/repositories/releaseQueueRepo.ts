/**
 * Release Queue Repository - Test-friendly queries against the release_queue table.
 *
 * These functions accept an explicit Database instance (like profileRepository)
 * so they can be unit-tested against an in-memory database.
 */

import type Database from "better-sqlite3";

/**
 * Loads the set of airdates (YYYY-MM-DD) that already have a MAIN-show
 * release_queue row for a profile — used by the FTP poller to avoid
 * re-downloading a scheduled program that is already queued.
 *
 * WHY is_promo = 0: promos for the same airdate live in the SAME table. Without
 * this filter, a promo already queued for airdate X would make the poller's
 * pre-download dedupe treat X as "already queued" and skip DOWNLOADING the main
 * show for X. The main file then never arrives and the calendar reports
 * "file never arrived" even though it is sitting on the FTP. Mirrors the
 * engine-side filter in ProfileEngine.hasNonErrorReleaseQueueItemForAirdate();
 * the poller pre-filter runs earlier and would otherwise shadow that logic.
 *
 * WHY exclude error/cancelled: those rows represent non-events — a failed or
 * cancelled attempt must not permanently suppress re-downloading the program.
 *
 * @param db        - Database instance
 * @param profileId - Profile whose queued main airdates to load
 * @returns Set of "YYYY-MM-DD" airdate strings for O(1) lookup
 */
export const loadScheduledMainAirdates = (
  db: Database.Database,
  profileId: number
): Set<string> => {
  const rows = db
    .prepare(
      `SELECT DISTINCT parsed_airdate
       FROM release_queue
       WHERE profile_id = ?
         AND is_promo = 0
         AND status NOT IN ('error', 'cancelled')
         AND parsed_airdate IS NOT NULL`
    )
    .all(profileId) as Array<{ parsed_airdate: string }>;

  return new Set(rows.map((r) => r.parsed_airdate));
};

/** Result of approving a show's waiting promos in one go. */
export interface BulkPromoApproval {
  /** Promos approved, with the pre-mix copy each no longer needs (if any). */
  approved: Array<{ id: number; originalFilePath: string | null }>;
  /** Promos left waiting because the automatic check flagged them. */
  leftFlagged: number;
}

/**
 * Approves every promo of one show that is waiting for verification and that
 * the automatic check did NOT flag.
 *
 * WHY this exists: when the operator switches a show to auto-approve from the
 * To Do page, they are saying "the tagging works for this show". The promos
 * already waiting in the list were mixed by that same tagging, so leaving
 * them there for manual approval contradicts what was just decided.
 *
 * WHY flagged promos are left alone: auto-approve itself never releases a mix
 * the check flagged (it holds it for a person). Approving them here would be
 * more lenient than the mode being switched on, and would release exactly the
 * mixes most likely to be wrong.
 *
 * WHY the review outcome is "auto_approved", not "approved": nobody listened
 * to these. History's record of who checked what has to stay truthful.
 *
 * Runs in one transaction so a failure part-way leaves nothing half-approved.
 *
 * @param db - Database connection.
 * @param profileId - The show whose waiting promos to approve.
 * @returns What was approved and how many were left; never partially applied.
 */
export const approveUnflaggedPromos = (
  db: Database.Database,
  profileId: number
): BulkPromoApproval => {
  const run = db.transaction((): BulkPromoApproval => {
    const rows = db
      .prepare(
        `SELECT rq.id, rq.original_file_path, rq.tag_review_id, tr.verdict
         FROM release_queue rq
         LEFT JOIN promo_tag_reviews tr ON tr.id = rq.tag_review_id
         WHERE rq.profile_id = ?
           AND rq.is_promo = 1
           AND rq.tagging_state = 'awaiting_verification'
           AND rq.status NOT IN ('released', 'cancelled')`
      )
      .all(profileId) as Array<{
      id: number;
      original_file_path: string | null;
      tag_review_id: number | null;
      verdict: string | null;
    }>;

    const result: BulkPromoApproval = { approved: [], leftFlagged: 0 };
    const approve = db.prepare(
      "UPDATE release_queue SET tagging_state = 'approved', original_file_path = NULL WHERE id = ?"
    );
    const markReview = db.prepare("UPDATE promo_tag_reviews SET outcome = 'auto_approved' WHERE id = ?");

    for (const row of rows) {
      if (row.verdict === "flag") {
        result.leftFlagged++;
        continue;
      }
      approve.run(row.id);
      if (row.tag_review_id != null) markReview.run(row.tag_review_id);
      result.approved.push({ id: row.id, originalFilePath: row.original_file_path });
    }
    return result;
  });
  return run();
};

/** A promo taken out of the queue, with the files it leaves behind. */
export interface RemovedPromo {
  id: number;
  profileId: number;
  filename: string;
  /** Every copy the row pointed at (mix, untagged original), without repeats. */
  files: string[];
}

/**
 * Takes one promo that has not been released yet out of the queue.
 *
 * WHY the row is deleted rather than marked "cancelled": a removed promo is
 * meant to be gone. A leftover row would still be listed in the calendar's day
 * view. Its processing job and its tag check stay in History.
 *
 * WHY only status "pending": a released promo is the station's delivery
 * record, and removing the row would not take the file back out of automation.
 *
 * WHY the tag check is marked "removed": whatever the operator disliked, this
 * cue must not count as a good example for the show's next checks. It is not
 * "rejected" either, because that would record that the check got it wrong.
 *
 * The caller deletes the returned files. Doing that after the transaction
 * means a crash can leave a stray file (which To Do lists), never a queue row
 * that points at a missing file.
 *
 * @param db - Database connection.
 * @param releaseQueueId - The queue row to remove.
 * @returns The removed promo, or null when there is no such unreleased promo.
 */
export const removeUnreleasedPromo = (
  db: Database.Database,
  releaseQueueId: number
): RemovedPromo | null => {
  const run = db.transaction((): RemovedPromo | null => {
    const row = db
      .prepare(
        `SELECT id, profile_id, file_path, tagged_file_path, original_file_path, tag_review_id
         FROM release_queue
         WHERE id = ? AND is_promo = 1 AND status = 'pending'`
      )
      .get(releaseQueueId) as
      | {
          id: number;
          profile_id: number;
          file_path: string;
          tagged_file_path: string | null;
          original_file_path: string | null;
          tag_review_id: number | null;
        }
      | undefined;
    if (!row) return null;

    if (row.tag_review_id != null) {
      db.prepare("UPDATE promo_tag_reviews SET outcome = 'removed' WHERE id = ?").run(row.tag_review_id);
    }
    db.prepare("DELETE FROM release_queue WHERE id = ?").run(row.id);

    const files = [row.file_path, row.tagged_file_path, row.original_file_path].filter(
      (f): f is string => Boolean(f)
    );
    return {
      id: row.id,
      profileId: row.profile_id,
      filename: row.file_path.split(/[/\\]/).pop() || row.file_path,
      files: [...new Set(files)],
    };
  });
  return run();
};
