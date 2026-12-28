/**
 * Resolves the on-disk source for a queued release.
 *
 * WHY this exists: release_queue.file_path is an ABSOLUTE path captured when
 * the file was processed — it embeds the Windows account that was running at
 * the time (…\Users\<name>\AppData\Roaming\the-bridge\holding\…). Moving the
 * app to another machine or another account therefore invalidates every
 * pending row at once: the file is present in the NEW holding folder under the
 * same name, but the scheduler is looking for it at the old address and fails
 * with "Source file not found".
 *
 * Rather than rewriting the stored rows during a migration (there are >1000 of
 * them, and any new one processed before the move would need the same
 * treatment), resolution falls back to the current holding directory.
 */
import path from "node:path";

/**
 * Finds the file for a queued release.
 *
 * Resolution order:
 *   1. the stored absolute path, when it still exists (same machine — cheapest
 *      and always correct)
 *   2. <holdingDir>/<basename>, for a queue inherited from another machine
 *
 * @param storedPath - release_queue.file_path as recorded at processing time
 * @param holdingDir - this machine's holding directory
 * @param exists     - existence predicate (injected so this stays unit testable)
 * @returns the usable path, or null when the file is genuinely missing
 */
export function resolveHoldingSource(
  storedPath: string,
  holdingDir: string,
  exists: (candidate: string) => boolean
): string | null {
  // WHY guard: a corrupt/empty row would otherwise basename() to "" and
  // resolve to the holding directory itself, which "exists" — releasing a
  // directory instead of surfacing the bad row.
  if (!storedPath) return null;

  if (exists(storedPath)) return storedPath;

  const basename = path.win32.basename(storedPath.replace(/\//g, "\\"));
  if (!basename) return null;

  const fallback = path.win32.join(holdingDir, basename);

  // WHY the equality check: when the stored path already points into this
  // machine's holding dir, the fallback is the same path we just found absent.
  // Returning it would be a false positive that fails later and less clearly.
  if (fallback.toLowerCase() === storedPath.replace(/\//g, "\\").toLowerCase()) return null;

  return exists(fallback) ? fallback : null;
}
