/**
 * Finds the source file behind a queued promo.
 *
 * WHY this is needed: a queue row keeps the promo's air date but not the name
 * of the file it was made from (the copy in holding is renamed). The date is
 * read back out of each candidate name by the same rule processJob() uses, so
 * a file found here is queued under the same date and replaces the old copy.
 */
import type { IShowProfile } from "../../shared/types";
import { extractAirdate, parseFilenameTokens } from "./fileTokenUtils";

/**
 * @param filenames - Candidate names (a promo folder, or the download record).
 * @param profile - The show the promo belongs to.
 * @param airdate - The promo's air date, YYYY-MM-DD (a time part is ignored).
 * @returns The names that are this show's promo for that date; empty when the
 *   show has no promo pattern or none match.
 */
export const findPromoFilesForAirdate = (
  filenames: string[],
  profile: IShowProfile,
  airdate: string
): string[] => {
  const pattern = profile.promo?.filePattern;
  if (!pattern) return [];
  const wanted = airdate.split("T")[0];
  return filenames.filter((name) => {
    const match = parseFilenameTokens(name, pattern);
    return match !== null && extractAirdate(match) === wanted;
  });
};
