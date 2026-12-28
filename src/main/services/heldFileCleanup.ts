/**
 * Deletes the copies a removed promo leaves in the holding folder.
 */
import * as fs from "fs";
import * as path from "path";
import { logger } from "../utils/logger";
import { resolveHoldingSource } from "../engine/holdingPath";

/**
 * Best-effort delete of held files; never throws.
 *
 * WHY only inside the holding folder: the paths come from the database. A
 * wrong one must never be able to delete a source file or something already
 * delivered to automation.
 *
 * @param files - Paths recorded on the queue row. A path from another machine
 *   or Windows account is looked up by name in this holding folder.
 * @param holdingDir - This machine's holding folder.
 * @returns Names of files that are still there (locked, for example). To Do
 *   lists those as stranded files, where they can be deleted later.
 */
export const deleteHeldFiles = (files: string[], holdingDir: string): string[] => {
  const base = path.resolve(holdingDir).toLowerCase() + path.sep;
  const left: string[] = [];
  for (const stored of files) {
    const file = resolveHoldingSource(stored, holdingDir, (p) => fs.existsSync(p));
    if (!file) continue; // already gone
    if (!path.resolve(file).toLowerCase().startsWith(base)) {
      logger.warn(`[HeldFiles] Not deleting a file outside the holding folder: ${file}`);
      continue;
    }
    try {
      fs.unlinkSync(file);
    } catch (err) {
      logger.warn(`[HeldFiles] Could not delete ${file}:`, err);
      left.push(path.basename(file));
    }
  }
  return left;
};
