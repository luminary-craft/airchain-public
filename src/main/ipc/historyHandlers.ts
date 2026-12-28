/**
 * History IPC handlers — read-only queries behind the History page.
 *
 * The page answers "what happened?": every job still on record, and every
 * automated tag check with what the operator then did. Nothing here changes
 * any data.
 */
import { ipcMain } from "electron";
import { logger } from "../utils/logger";
import { getJobsWithinLastDays } from "../database/repositories/jobRepo";
import { getAllProfiles } from "../database/repositories/profileRepo";
import { listTagReviews } from "../database/repositories/tagReviewRepo";
import type { HistoryJob } from "../../shared/history";

/** Furthest back the page may ask for. Job retention is usually 30 days. */
const MAX_HISTORY_DAYS = 365;
const DEFAULT_HISTORY_DAYS = 30;

export const registerHistoryHandlers = (): void => {
  /**
   * Jobs from the last N days, newest first, each with its show's name.
   *
   * WHY the name is attached here: a job row only stores the show's id, and
   * the page filters and searches by name. Joining once in the main process
   * is simpler than every caller loading all profiles to translate ids.
   */
  ipcMain.handle("history:getJobs", async (_event, days?: number) => {
    try {
      const safeDays =
        typeof days === "number" && Number.isFinite(days) && days > 0
          ? Math.min(Math.floor(days), MAX_HISTORY_DAYS)
          : DEFAULT_HISTORY_DAYS;
      const names = new Map(getAllProfiles().map((p) => [p.id, p.name]));
      const jobs: HistoryJob[] = getJobsWithinLastDays(safeDays).map((job) => ({
        ...job,
        // A job can outlive its show; keep the row, under a placeholder.
        profileName: names.get(job.profileId) ?? "(deleted show)",
      }));
      return { success: true, data: jobs };
    } catch (err) {
      logger.error("[HistoryHandlers] getJobs failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /** Recent automated tag checks, newest first. */
  ipcMain.handle("history:getTagReviews", async (_event, limit?: number) => {
    try {
      return { success: true, data: listTagReviews(limit) };
    } catch (err) {
      logger.error("[HistoryHandlers] getTagReviews failed:", err);
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
};
