/**
 * To-Do IPC Handlers — surfaces promo work items and handles approve/reject.
 *
 * Promo workflow states (see migration 010):
 *   manual_pending        — user must place cue for this promo
 *   awaiting_verification — auto-tagged mix ready, waiting on user approve/reject
 *   approved              — release scheduler will pick up on next tick
 *   rejected              — transitional; reject flow re-sets to manual_pending
 *   auto_pending          — reserved for future async mix queuing
 */

import { ipcMain } from "electron";
import * as fs from "fs";
import * as path from "path";
import { getConnection } from "../database/connection";
import { logger } from "../utils/logger";
import { PromoTagService } from "../services/promoTagService";
import { getActiveProfiles, getProfileById } from "../database/repositories/profileRepo";
import { MetadataService } from "../engine/metadata";
import { applyPromoMetadataOverlay } from "../engine/promoMetadata";
import { applyTemplate, parseFilenameTokens, buildTokenMap } from "../engine/fileTokenUtils";
import type { IShowProfile } from "../../shared/types";
import { composeTodayLineup, type QueueRowInput } from "./todayLineupComposer";
import { calendarService } from "../services/calendarService";
import { getPromoStreakService } from "../services/promoStreakService";
import { failedCheckDetails } from "../services/promoMixReview";
import { parseTagReview, setTagReviewOutcomeForQueueRow } from "../database/repositories/tagReviewRepo";
import { attributeOrphan, type OrphanCandidate } from "../engine/holdingTemplateMatcher";
import { ReleaseScheduler, recalculatePendingReleaseTimes } from "../engine/release-scheduler";
import { resolveHoldingSource } from "../engine/holdingPath";
import { deleteHeldFiles } from "../services/heldFileCleanup";
import { approveUnflaggedPromos, removeUnreleasedPromo } from "../database/repositories/releaseQueueRepo";

export type PromoWorkSection = "manual" | "verification";

export interface PromoWorkItem {
  releaseQueueId: number;
  profileId: number;
  profileName: string;
  section: PromoWorkSection;
  filename: string;
  filePath: string;
  taggedFilePath: string | null;
  originalFilePath: string | null;
  airdate: string | null;
  releaseTime: string;
  taggingState: string;
  /** Consecutive clean approvals of this profile's auto-tagged promos. */
  verifiedStreak?: number;
  /** True when the streak justifies suggesting auto-approve for this profile. */
  recommendAutoApprove?: boolean;
  /**
   * Reasons the automated tag review flagged this promo (empty when it passed
   * or no review ran). Shown on the verification card so the operator knows
   * what to listen for.
   */
  reviewFlags?: string[];
}

interface PromoRow {
  id: number;
  profile_id: number;
  profile_name: string;
  file_path: string;
  tagged_file_path: string | null;
  original_file_path: string | null;
  parsed_airdate: string | null;
  release_time: string;
  tagging_state: string;
  /** promo_tag_reviews.review_json via LEFT JOIN; NULL when no review exists. */
  review_json: string | null;
}

const basename = (p: string): string => {
  const parts = p.split(/[/\\]/);
  return parts[parts.length - 1] || p;
};

const sectionForState = (state: string): PromoWorkSection | null => {
  if (state === "manual_pending") return "manual";
  if (state === "awaiting_verification") return "verification";
  return null;
};

/**
 * Best-effort delete of a file path; logs but never throws.
 * Used in approve/reject cleanup where a stale file would only waste disk.
 */
const safeUnlink = (p: string | null): void => {
  if (!p) return;
  try {
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch (err) {
    logger.warn(`[TodoHandlers] Failed to delete ${p}:`, err);
  }
};

/**
 * Re-inject BWF BEXT / CART / LIST-INFO metadata into a WAV file after the
 * manual tag mix rebuilds it.
 *
 * WHY: previewMix runs FFmpeg with `-filter_complex ... -map [out]`, which
 * re-encodes the WAV and silently drops every non-standard RIFF chunk
 * (BWF BEXT, CART, LIST-INFO). The file that came out of the initial
 * processing pipeline had those chunks; after the mix they are gone. Without
 * this step, manually-approved promos arrive at automation with empty Title /
 * Artist / CART category / cut ID fields.
 *
 * This mirrors ProfileEngine.injectMetadata — we build the same token map,
 * resolve templates the same way, and write through the same MetadataService.
 * The only difference is that we recover tokens from the DB row's airdate +
 * the file basename rather than from the original source match.
 */
const reinjectMetadataAfterMix = (
  wavPath: string,
  profile: IShowProfile,
  parsedAirdate: string | null,
): void => {
  if (profile.export?.format !== "wav") return;

  // Rebuild the match + token map from what we have. The file in holding was
  // renamed via holdTemplate, so regex capture groups from the original source
  // filename are gone — named tokens (year/month/day/dayOfWeek/showName/…) are
  // still recoverable, which is what the metadata templates reference.
  const filename = path.basename(wavPath);
  const inputBase = filename.replace(/\.[^.]+$/, "");
  const filePattern = profile.source?.filePattern || "";
  const match = filePattern ? parseFilenameTokens(filename, filePattern) : null;
  const tokens = buildTokenMap(match, inputBase, profile);

  // Promo files use profile.promo.metadataOverride to override title/artist/
  // cutId/category/outcue/dates/times. Reading profile.metadata.* directly
  // would write the MAIN SHOW's values into a promo, which is exactly what
  // the engine does NOT do — its initial injection uses buildPromoProfile,
  // which applies the same overlay. We route through the same helper so the
  // manually-cued path and the auto-approved path produce identical chunks.
  const metadata = applyPromoMetadataOverlay(
    profile.metadata,
    profile.promo?.metadataOverride
  );

  // Override the date tokens with the authoritative parsed_airdate from DB,
  // since the holding filename may not carry the original date substring.
  if (parsedAirdate) {
    const [y, m, d] = parsedAirdate.split("T")[0].split("-");
    if (y && m && d) {
      tokens.year = y;
      tokens.month = m;
      tokens.day = d;
      const dateObj = new Date(Number(y), Number(m) - 1, Number(d));
      if (!Number.isNaN(dateObj.getTime())) {
        tokens.dayOfWeek = dateObj.toLocaleDateString("en-US", { weekday: "long" });
        tokens.dayOfWeekShort = dateObj.toLocaleDateString("en-US", { weekday: "short" });
      }
    }
  }

  const title  = applyTemplate(metadata.map.title,  tokens, match);
  const artist = applyTemplate(metadata.map.artist, tokens, match);
  const cutId  = applyTemplate(metadata.map.cutId,  tokens, match);

  let startDate = applyTemplate(metadata.cart.startDate || "", tokens, match);
  let endDate   = applyTemplate(metadata.cart.endDate   || "", tokens, match);
  if (!startDate && tokens.year && tokens.month && tokens.day) {
    startDate = `${tokens.year}/${tokens.month}/${tokens.day}`;
  }
  if (!endDate && startDate && tokens.year && tokens.month && tokens.day) {
    endDate = `${tokens.year}/${tokens.month}/${tokens.day}`;
  }
  const startTime = metadata.cart.startTime || "00:00:00";
  const endTime   = metadata.cart.endTime   || "23:59:00";

  const svc = new MetadataService();
  // Write in place: MetadataService reads the input buffer fully before
  // writing the output, so input and output paths may be identical.
  svc.injectMetadata(
    wavPath,
    wavPath,
    {
      description:         title,
      originator:          artist,
      originatorReference: cutId,
    },
    {
      title,
      artist,
      cutId,
      category: metadata.cart.categoryId,
      outCue:   metadata.cart.outcue,
      startDate,
      endDate,
      startTime,
      endTime,
    },
    {
      album:   applyTemplate(metadata.additional?.album   || "", tokens, match),
      year:    applyTemplate(metadata.additional?.year    || "", tokens, match),
      genre:   applyTemplate(metadata.additional?.genre   || "", tokens, match),
      comment: applyTemplate(metadata.additional?.comment || "", tokens, match),
    },
  );
};

export const registerTodoHandlers = (): void => {
  /**
   * Returns ALL promo items that require user action, in both sections.
   * Renderer splits them by `section` for display.
   */
  ipcMain.handle("todo:getPromoWorkItems", async () => {
    try {
      const db = getConnection();
      const rows = db
        .prepare(
          `
          SELECT rq.id, rq.profile_id, rq.file_path, rq.tagged_file_path,
                 rq.original_file_path, rq.parsed_airdate, rq.release_time,
                 rq.tagging_state, p.name as profile_name,
                 tr.review_json
          FROM release_queue rq
          JOIN profiles p ON rq.profile_id = p.id
          LEFT JOIN promo_tag_reviews tr ON tr.id = rq.tag_review_id
          WHERE rq.is_promo = 1
            AND rq.tagging_state IN ('manual_pending','awaiting_verification')
            AND rq.status NOT IN ('released','cancelled')
          ORDER BY COALESCE(rq.parsed_airdate, rq.release_time) ASC
          `
        )
        .all() as PromoRow[];

      const streaks = getPromoStreakService();
      // Shows already on auto-approve. WHY: the "switch to auto-approve"
      // suggestion used to look only at the approval streak, so it stayed on
      // screen after the operator had accepted it, as if nothing had happened.
      const alreadyAuto = new Set(
        getActiveProfiles()
          .filter((p) => p.promo?.tagMix?.autoApprove)
          .map((p) => p.id)
      );
      const items: PromoWorkItem[] = rows
        .map((r) => {
          const section = sectionForState(r.tagging_state);
          if (!section) return null;
          // Only meaningful while the mix is awaiting a decision; once a promo
          // is rejected to manual cueing the old mix's flags no longer apply.
          const review = section === "verification" ? parseTagReview(r.review_json) : null;
          return {
            releaseQueueId: r.id,
            profileId: r.profile_id,
            profileName: r.profile_name,
            section,
            filename: basename(r.file_path),
            filePath: r.file_path,
            taggedFilePath: r.tagged_file_path,
            originalFilePath: r.original_file_path,
            airdate: r.parsed_airdate,
            releaseTime: r.release_time,
            taggingState: r.tagging_state,
            // Verification-confidence tracking (see promoStreakService).
            verifiedStreak: streaks.getStreak(r.profile_id),
            recommendAutoApprove:
              section === "verification" &&
              !alreadyAuto.has(r.profile_id) &&
              streaks.shouldRecommendAutoApprove(r.profile_id),
            reviewFlags: review ? failedCheckDetails(review) : [],
          } as PromoWorkItem;
        })
        .filter((x): x is PromoWorkItem => x !== null);

      return { success: true, data: items };
    } catch (err) {
      logger.error("[TodoHandlers] getPromoWorkItems failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /** Approve an awaiting_verification row — scheduler picks it up next tick. */
  ipcMain.handle("todo:approvePromo", async (_e, releaseQueueId: number) => {
    try {
      const db = getConnection();
      const row = db
        .prepare(
          "SELECT id, profile_id, tagging_state, original_file_path FROM release_queue WHERE id = ?"
        )
        .get(releaseQueueId) as
        | { id: number; profile_id: number; tagging_state: string; original_file_path: string | null }
        | undefined;
      if (!row) return { success: false, error: "Row not found" };
      if (row.tagging_state !== "awaiting_verification") {
        return {
          success: false,
          error: `Cannot approve — current state is ${row.tagging_state}`,
        };
      }
      db.prepare(
        "UPDATE release_queue SET tagging_state = 'approved' WHERE id = ?"
      ).run(releaseQueueId);
      // A person accepted this mix: its cue becomes part of the show's
      // baseline for the automated review's cue-history check.
      setTagReviewOutcomeForQueueRow(releaseQueueId, "approved");

      // Clean approval = the auto-tagger was right again — extend the streak.
      const streak = getPromoStreakService().recordApproval(row.profile_id);
      logger.info(
        `[TodoHandlers] Promo approved without intervention (profile ${row.profile_id}, streak ${streak})`
      );

      // WHY: Once approved, the original pre-mix copy is no longer needed.
      // Delete it immediately rather than waiting for retention sweep.
      safeUnlink(row.original_file_path);
      db.prepare(
        "UPDATE release_queue SET original_file_path = NULL WHERE id = ?"
      ).run(releaseQueueId);

      return { success: true };
    } catch (err) {
      logger.error("[TodoHandlers] approvePromo failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /**
   * Approve every waiting promo of one show that the automatic check did not
   * flag. Called right after the operator switches the show to auto-approve
   * from the To Do page (see approveUnflaggedPromos for the reasoning).
   *
   * Returns how many were approved and how many were left because the check
   * flagged them, so the page can tell the operator exactly what happened.
   */
  ipcMain.handle("todo:approveWaitingPromos", async (_e, profileId: number) => {
    try {
      if (typeof profileId !== "number" || !Number.isInteger(profileId)) {
        return { success: false, error: "Invalid profile id" };
      }
      const result = approveUnflaggedPromos(getConnection(), profileId);
      // The pre-mix copies are no longer needed. Best-effort, outside the
      // transaction: a file that will not delete must not undo the approvals.
      for (const row of result.approved) safeUnlink(row.originalFilePath);
      logger.info(
        `[TodoHandlers] Auto-approve switched on for profile ${profileId}: approved ` +
          `${result.approved.length} waiting promo(s), left ${result.leftFlagged} flagged for verification`
      );
      return { success: true, data: { approved: result.approved.length, leftFlagged: result.leftFlagged } };
    } catch (err) {
      logger.error("[TodoHandlers] approveWaitingPromos failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /**
   * Reject an awaiting_verification row:
   *   - Swap file_path back to original_file_path (the raw unmixed promo)
   *   - Delete the mixed file to reclaim disk
   *   - Transition to 'manual_pending' so it surfaces in the manual section
   */
  ipcMain.handle("todo:rejectPromo", async (_e, releaseQueueId: number) => {
    try {
      const db = getConnection();
      const row = db
        .prepare(
          `SELECT id, profile_id, file_path, tagged_file_path, original_file_path, tagging_state
           FROM release_queue WHERE id = ?`
        )
        .get(releaseQueueId) as
        | {
            id: number;
            profile_id: number;
            file_path: string;
            tagged_file_path: string | null;
            original_file_path: string | null;
            tagging_state: string;
          }
        | undefined;
      if (!row) return { success: false, error: "Row not found" };
      if (row.tagging_state !== "awaiting_verification") {
        return {
          success: false,
          error: `Cannot reject — current state is ${row.tagging_state}`,
        };
      }
      // Checked on disk as well as in the row: sending a promo to manual
      // cueing without its file would leave it there with nothing to cue.
      const original = row.original_file_path
        ? resolveHoldingSource(row.original_file_path, ReleaseScheduler.getHoldingDirectory(), (p) =>
            fs.existsSync(p)
          )
        : null;
      if (!original) {
        return {
          success: false,
          error: "The untagged copy of this promo is missing, so it cannot go back for manual tagging.",
          // Lets the page offer Remove instead of a dead end.
          data: { originalMissing: true },
        };
      }

      db.prepare(
        `UPDATE release_queue
         SET tagging_state = 'manual_pending',
             file_path = ?,
             tagged_file_path = NULL
         WHERE id = ?`
      ).run(original, releaseQueueId);
      // A person rejected this mix: keep its cue OUT of the show's baseline so
      // the automated review never learns a wrong cue as normal.
      setTagReviewOutcomeForQueueRow(releaseQueueId, "rejected");

      // Remove the now-orphan mixed file
      if (row.tagged_file_path && row.tagged_file_path !== row.original_file_path) {
        safeUnlink(row.tagged_file_path);
      } else if (row.file_path !== row.original_file_path) {
        safeUnlink(row.file_path);
      }

      // The auto-tagger got one wrong — confidence starts over for this show.
      getPromoStreakService().recordRejection(row.profile_id);

      return { success: true };
    } catch (err) {
      logger.error("[TodoHandlers] rejectPromo failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /**
   * Take one unreleased promo out of the process and delete its held copies.
   *
   * The source file, anything already released and the show's approval streak
   * are left alone. The download record stays too, so the promo does not come
   * straight back on the next scan.
   */
  ipcMain.handle("todo:removePromo", async (_e, releaseQueueId: number) => {
    try {
      const removed = removeUnreleasedPromo(getConnection(), releaseQueueId);
      if (!removed) {
        return { success: false, error: "This promo is no longer waiting. It may have just been released." };
      }
      const filesLeft = deleteHeldFiles(removed.files, ReleaseScheduler.getHoldingDirectory());
      logger.info(
        `[TodoHandlers] Promo removed by operator: ${removed.filename} (row ${removed.id}, profile ${removed.profileId})`
      );
      return { success: true, data: { filename: removed.filename, filesLeft } };
    } catch (err) {
      logger.error("[TodoHandlers] removePromo failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /**
   * Builds attribution candidates for orphan matching: each active profile's
   * holding template, field values (strict-pass literals), and the basenames
   * of its existing queue rows (loose-pass shape tie-break).
   */
  const buildOrphanCandidates = (): { candidates: OrphanCandidate[]; nameById: Map<number, string> } => {
    const db = getConnection();
    const profiles = getActiveProfiles();

    // One query for everyone's recent row basenames — the shape evidence.
    const rows = db
      .prepare(
        `SELECT profile_id, file_path FROM release_queue ORDER BY id DESC LIMIT 1000`
      )
      .all() as Array<{ profile_id: number; file_path: string }>;
    const basenamesByProfile = new Map<number, string[]>();
    for (const r of rows) {
      if (!r.file_path) continue;
      const list = basenamesByProfile.get(r.profile_id) || [];
      list.push(basename(r.file_path));
      basenamesByProfile.set(r.profile_id, list);
    }

    const nameById = new Map<number, string>();
    const candidates: OrphanCandidate[] = profiles.map((p) => {
      nameById.set(p.id, p.name);
      return {
        profileId: p.id,
        template: p.metadata?.renaming?.holdingTemplate,
        tokenValues: { showPrefix: p.showPrefix, showName: p.showName },
        rowBasenames: basenamesByProfile.get(p.id) || [],
      };
    });

    return { candidates, nameById };
  };

  /**
   * Lists stranded holding files (no active queue row), each attributed to a
   * profile via reverse holdingTemplate matching where possible.
   *
   * WHY this surface exists: a deleted pending row (accidental retry/cleanup
   * click) silently strands its file — the show never airs and the only
   * signal was an hourly log warning nobody reads. This puts it on the To-Do
   * page with a one-click fix.
   */
  ipcMain.handle("todo:getHoldingOrphans", async () => {
    try {
      const orphans = ReleaseScheduler.getHoldingOrphans();
      const { candidates, nameById } = buildOrphanCandidates();

      const data = orphans.map((o) => {
        // Promo holding files carry a "YYYY-MM-DD__" prefix; requeueing them
        // is not supported (they need the tagging pipeline context).
        const promoPrefix = o.filename.match(/^(\d{4}-\d{2}-\d{2})__/);
        if (promoPrefix) {
          return {
            ...o,
            matchedProfileId: null,
            matchedProfileName: null,
            parsedAirdate: promoPrefix[1],
            isPromoFile: true,
          };
        }

        const attribution = attributeOrphan(o.filename, candidates);
        return {
          ...o,
          matchedProfileId: attribution?.profileId ?? null,
          matchedProfileName: attribution ? (nameById.get(attribution.profileId) ?? null) : null,
          parsedAirdate: attribution?.airdate ?? null,
          isPromoFile: false,
        };
      });

      return { success: true, data };
    } catch (err) {
      logger.error("[TodoHandlers] getHoldingOrphans failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /**
   * Re-queues a stranded holding file under the profile whose holdingTemplate
   * matches it. Release time is recomputed by the same logic the scheduler
   * uses for profile edits; past-due times release on the next tick.
   */
  ipcMain.handle("todo:requeueOrphan", async (_e, filePath: string) => {
    try {
      // Re-derive everything server-side — never trust renderer attribution.
      const holdingDir = ReleaseScheduler.getHoldingDirectory();
      const resolved = path.resolve(filePath);
      if (!resolved.startsWith(path.resolve(holdingDir))) {
        return { success: false, error: "File is not in the holding directory" };
      }
      if (!fs.existsSync(resolved)) {
        return { success: false, error: "File no longer exists" };
      }

      const filename = path.basename(resolved);
      const { candidates, nameById } = buildOrphanCandidates();
      const attribution = attributeOrphan(filename, candidates);
      if (!attribution) {
        return {
          success: false,
          error:
            "No unique profile match for this file — re-queueing under a guessed profile " +
            "would release it under the wrong name. Handle it manually or delete it.",
        };
      }
      const profile = getProfileById(attribution.profileId);
      if (!profile) {
        return { success: false, error: "Matched profile no longer exists" };
      }

      // Queue with a provisional release time 5 minutes out, then let the
      // shared recalculation derive the real one from the profile's schedule.
      // WHY the grace period: a re-queued past-due file releases immediately;
      // if anything about the attribution is off, this window is the
      // operator's only chance to catch it before the file moves.
      const rowId = await ReleaseScheduler.addToQueue(
        profile.id,
        resolved,
        attribution.airdate,
        new Date(Date.now() + 5 * 60 * 1000).toISOString()
      );
      const recalced = recalculatePendingReleaseTimes(profile);

      logger.info(
        `[TodoHandlers] Re-queued orphan ${filename} as row ${rowId} for "${nameById.get(profile.id)}" ` +
          `(airdate ${attribution.airdate ?? "unknown"}, ${recalced} release time(s) recalculated)`
      );
      return {
        success: true,
        data: { rowId, profileName: profile.name, airdate: attribution.airdate },
      };
    } catch (err) {
      logger.error("[TodoHandlers] requeueOrphan failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /**
   * "Not now" on the auto-approve recommendation banner. The banner stays
   * hidden until the streak grows past the value it had when dismissed.
   */
  ipcMain.handle("todo:dismissAutoApproveRecommendation", async (_e, profileId: number) => {
    try {
      if (!Number.isFinite(profileId)) {
        return { success: false, error: "Invalid profile id" };
      }
      getPromoStreakService().dismissRecommendation(profileId);
      return { success: true };
    } catch (err) {
      logger.error("[TodoHandlers] dismissAutoApproveRecommendation failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /**
   * Mark a manual_pending row as ready to release.
   *
   * Intended to be called after the user has placed the per-promo cue point
   * via the PromoTab and re-mixed the file. For this first cut, we simply
   * flip the state to 'approved' — the scheduler will release whatever file
   * currently sits at file_path.
   *
   * NOTE: Future enhancement — accept a cueSec argument and run the tag mix
   * server-side here so the user doesn't need to separately trigger it.
   */
  ipcMain.handle("todo:markManualReady", async (_e, releaseQueueId: number) => {
    try {
      const db = getConnection();
      const row = db
        .prepare("SELECT id, tagging_state FROM release_queue WHERE id = ?")
        .get(releaseQueueId) as { id: number; tagging_state: string } | undefined;
      if (!row) return { success: false, error: "Row not found" };
      if (row.tagging_state !== "manual_pending") {
        return {
          success: false,
          error: `Cannot mark ready — current state is ${row.tagging_state}`,
        };
      }
      db.prepare(
        "UPDATE release_queue SET tagging_state = 'approved' WHERE id = ?"
      ).run(releaseQueueId);
      return { success: true };
    } catch (err) {
      logger.error("[TodoHandlers] markManualReady failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /**
   * Apply a per-promo manual cue: mix the profile's tag into THIS row's file
   * at the user-placed cue point and transition the row to 'approved'.
   *
   * Why per-row instead of profile-wide cue: each promo has a different
   * speech-end position, so the manual cue must travel with the file, not
   * the profile.
   *
   * Side effects:
   *   - Writes a new mixed file next to the original (`*.tagged.wav`)
   *   - Updates row: file_path → mix, tagged_file_path → mix,
   *     original_file_path ← prior file_path (preserved for re-edit/audit),
   *     tagging_state → 'approved'
   */
  ipcMain.handle(
    "todo:applyManualTagAndApprove",
    async (_e, releaseQueueId: number, cueSec: number) => {
      try {
        if (!Number.isFinite(cueSec) || cueSec < 0) {
          return { success: false, error: `Invalid cue: ${cueSec}` };
        }

        const db = getConnection();
        const row = db
          .prepare(
            `SELECT id, profile_id, file_path, tagging_state, parsed_airdate
             FROM release_queue WHERE id = ?`
          )
          .get(releaseQueueId) as
          | {
              id: number;
              profile_id: number;
              file_path: string;
              tagging_state: string;
              parsed_airdate: string | null;
            }
          | undefined;

        if (!row) return { success: false, error: "Row not found" };
        if (row.tagging_state !== "manual_pending") {
          return {
            success: false,
            error: `Cannot apply cue — current state is ${row.tagging_state}`,
          };
        }
        if (!fs.existsSync(row.file_path)) {
          return { success: false, error: `Source file missing: ${row.file_path}` };
        }

        const profile = getProfileById(row.profile_id);
        const tagMix = profile?.promo?.tagMix;
        if (!profile || !tagMix?.enabled || !tagMix.tagFile) {
          return {
            success: false,
            error: "Profile is missing tag-mix config or tag file",
          };
        }
        if (!fs.existsSync(tagMix.tagFile)) {
          return { success: false, error: `Tag file missing: ${tagMix.tagFile}` };
        }

        // Write the mixed file alongside the original. Using `.tagged.wav`
        // mirrors the `.original.wav` convention used by the engine for
        // auto-mix snapshots, keeping holding-dir naming consistent.
        const dir = path.dirname(row.file_path);
        const ext = path.extname(row.file_path) || ".wav";
        const base = path.basename(row.file_path, ext);
        const mixedPath = path.join(dir, `${base}.tagged${ext}`);

        const svc = new PromoTagService();
        const ok = await svc.previewMix(row.file_path, tagMix.tagFile, mixedPath, cueSec, tagMix);
        if (!ok) {
          return { success: false, error: "FFmpeg mix failed — see main log" };
        }

        // Re-inject BWF/CART metadata: the FFmpeg mix rebuilds the WAV and
        // drops the broadcast chunks that were written during initial
        // processing. Without this, manually-approved promos land in
        // automation with empty Title/Artist/CART fields.
        // Non-fatal: a correctly mixed file is still better than discarding
        // the approval — just log and continue.
        try {
          reinjectMetadataAfterMix(mixedPath, profile, row.parsed_airdate);
        } catch (metaErr) {
          logger.warn(
            `[TodoHandlers] Metadata re-injection failed for ${mixedPath} (promo will release without BWF/CART):`,
            metaErr,
          );
        }

        // file_path is part of the match because the mix takes a few seconds.
        // If the promo was removed or run again meanwhile, this mix belongs to
        // a copy that no longer exists and must not be approved.
        const updated = db.prepare(
          `UPDATE release_queue
           SET tagging_state = 'approved',
               file_path = ?,
               tagged_file_path = ?,
               original_file_path = COALESCE(original_file_path, ?)
           WHERE id = ? AND file_path = ? AND tagging_state = 'manual_pending'`
        ).run(mixedPath, mixedPath, row.file_path, releaseQueueId, row.file_path);
        if (updated.changes === 0) {
          safeUnlink(mixedPath);
          return { success: false, error: "This promo was removed or replaced while the tag was being applied." };
        }

        return { success: true, data: { mixedPath } };
      } catch (err) {
        logger.error("[TodoHandlers] applyManualTagAndApprove failed:", err);
        return { success: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  /**
   * Compose today's lineup for MissionControl's TodayHalf card.
   *
   * Returns a TodayLineupResponse containing:
   *   - programs: all non-promo profiles expected to air today, with pipeline state
   *   - promos:   promo profiles expected today, with tagging state mapped to needsAttention
   *   - alerts:   errorCount, lateDeliveryCount, missingFileCount
   *
   * WHY a separate composer: the composition logic (state mapping, sorting,
   * alert counting) is fully testable without I/O. Only the data-fetch and
   * filesystem check live in this handler.
   */
  ipcMain.handle("todo:getTodayLineup", async () => {
    try {
      // Build today's date components once for consistency
      const now = new Date();
      const yyyy = now.getFullYear();
      const mm = String(now.getMonth() + 1).padStart(2, "0");
      const dd = String(now.getDate()).padStart(2, "0");
      const todayIso = `${yyyy}-${mm}-${dd}`;
      const dayOfWeek = String(now.getDay()); // "0"=Sun … "6"=Sat

      // Profiles store everything in a single `config_json` column — there
      // are no separate `schedule`/`promo` columns. Use the repository helper
      // which already handles parsing config_json into a full IShowProfile.
      const activeProfiles = getActiveProfiles();

      // Today's rows come from the calendar service — the SAME source the week
      // strip and day details read. WHY not a query of our own (as before): a
      // direct `parsed_airdate = today` lookup missed weekend shows whose one
      // file is dated Saturday but also covers Sunday, and files with no date
      // in the name. The calendar service already handles both, so using it
      // means the Today card cannot drift from the other screens again.
      const todaysPrograms = await calendarService.getProgramsForDate(todayIso);
      const queueRows: QueueRowInput[] = todaysPrograms.map((p) => ({
        id: p.id,
        profile_id: p.profileId,
        status: p.status,
        release_time: p.releaseTime ?? null,
        // The calendar's day for this row (may differ from the filename's date
        // for a weekend block) — by definition today.
        parsed_airdate: p.airdate,
        file_path: p.filePath ?? "",
        tagging_state: p.taggingState ?? null,
        is_promo: p.isPromo ? 1 : 0,
        error_message: p.errorMessage ?? null,
        profile_name: p.profileName,
      }));

      const result = composeTodayLineup({
        todayIso,
        dayOfWeek,
        activeProfiles,
        queueRows,
      });

      // Patch alerts.missingFileCount: check whether each held/processed
      // file still exists on disk. The composer can't do this — it has no
      // access to the filesystem — so we layer it on here.
      let missing = 0;
      for (const list of [result.programs, result.promos]) {
        for (const entry of list) {
          if (entry.releaseQueueId == null) continue;
          // Only check states where a file should be on disk
          if (
            entry.pipelineState !== "held" &&
            entry.pipelineState !== "processed"
          ) continue;
          const row = queueRows.find((r) => r.id === entry.releaseQueueId);
          // Empty path = unknown, not missing; never raise an alert on a guess.
          if (row && row.file_path && !fs.existsSync(row.file_path)) missing++;
        }
      }
      result.alerts.missingFileCount = missing;

      return { success: true, data: result };
    } catch (err) {
      logger.error("[TodoHandlers] getTodayLineup failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
};
