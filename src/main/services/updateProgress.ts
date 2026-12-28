/**
 * updateProgress — honest progress for an update download, and the rule for
 * when a new update check may start.
 *
 * Pure (no Electron, no I/O) so both rules are unit tested; updateService.ts
 * does the measuring and calls in.
 *
 * WHY this exists (0.2.11, Nov 2026): electron-updater downloads updates
 * "differentially" — it reuses the parts of the installer already on disk and
 * fetches only the changed blocks. Its progress percentage counts only those
 * fetched blocks, so on an update with one large new file it read 98% for many
 * minutes while 118 MB of a 317 MB installer was still to arrive. Pressing
 * Check Now then re-ran the "update available" handler, which reset the figure
 * to 0% while the same download carried on. It looked hung, then restarted.
 */

/** Update states this module reasons about (mirrors UpdateState in updateService). */
export type UpdateCheckState = "disabled" | "idle" | "checking" | "downloading" | "ready" | "error";

export interface DownloadProgressInput {
  /** electron-updater's own percentage (0-100); unreliable for differential downloads. */
  libraryPercent: number | null | undefined;
  /** Size of the partially assembled installer on disk, when it can be read. */
  bytesOnDisk: number | null | undefined;
  /** Full size of the new installer, from the update feed. */
  totalBytes: number | null | undefined;
}

export interface DownloadProgress {
  /** 0-99 while downloading; null when nothing trustworthy is known. */
  percent: number | null;
  /** Megabytes of the installer assembled so far; null when not measurable. */
  downloadedMb: number | null;
  totalMb: number | null;
}

const BYTES_PER_MB = 1024 * 1024;

const usable = (v: number | null | undefined): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;

/**
 * Works out what to show for a download in progress.
 *
 * Preference order:
 *   1. The partial installer's size on disk against its expected total. This is
 *      the one figure that cannot run ahead of reality: the file is assembled
 *      front to back, so it only reaches full size when everything is there.
 *   2. The library's percentage, when the file cannot be measured.
 *   3. Nothing — "Downloading…" with no number beats a made-up one.
 *
 * Capped at 99: 100 is reserved for the "update-downloaded" event, which only
 * fires after the finished file has been verified.
 */
export function resolveDownloadProgress(input: DownloadProgressInput): DownloadProgress {
  const totalMb = usable(input.totalBytes) ? Math.round(input.totalBytes / BYTES_PER_MB) : null;

  if (usable(input.bytesOnDisk) && usable(input.totalBytes)) {
    const percent = Math.min(99, Math.floor((input.bytesOnDisk / input.totalBytes) * 100));
    return {
      percent,
      downloadedMb: Math.round(Math.min(input.bytesOnDisk, input.totalBytes) / BYTES_PER_MB),
      totalMb,
    };
  }

  const lib = input.libraryPercent;
  if (typeof lib === "number" && Number.isFinite(lib) && lib >= 0) {
    return { percent: Math.min(99, Math.round(lib)), downloadedMb: null, totalMb };
  }
  return { percent: null, downloadedMb: null, totalMb };
}

/**
 * Whether a new update check may start.
 *
 * A check during a download achieves nothing useful — electron-updater answers
 * "already in progress" — but it re-fires the events that reset what the
 * operator sees. A check during a check is simply redundant. Every other state
 * may check, including "ready": a newer release may have been published.
 */
export function shouldStartUpdateCheck(state: UpdateCheckState): boolean {
  return state !== "downloading" && state !== "checking";
}
