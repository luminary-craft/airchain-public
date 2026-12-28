/**
 * Human-readable transfer progress for the Mission Control activity row.
 *
 * WHY this exists: the row rendered the bare word "Downloading". On a ~100 KB/s
 * link a 37 MB programme takes six minutes, during which a healthy transfer and
 * a wedged one look exactly the same. Showing movement — percent, rate, ETA —
 * is the difference between "it's working" and "something is stuck".
 */
import { formatCountdown } from "./formatCountdown";

/** Bytes as a compact human string: 512 B, 1.5 KB, 35.7 MB, 2.0 GB. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  // Bytes are whole; everything above gets one decimal so movement is visible.
  return i === 0 ? `${Math.round(value)} B` : `${value.toFixed(1)} ${units[i]}`;
}

export interface TransferDetailOptions {
  /** True when this transfer is queued behind another on the same connection. */
  queued?: boolean;
}

/**
 * Build the detail line for an in-flight transfer.
 *
 * @param bytes - bytes received so far.
 * @param total - expected size, when the directory listing supplied one.
 * @param elapsedMs - milliseconds since the transfer started.
 * @returns e.g. "50% · 1.0 MB/s · 10s left", "5.0 MB · 1.0 MB/s",
 *   or "waiting for connection…" when queued.
 */
export function formatTransferDetail(
  bytes: number,
  total: number | undefined,
  elapsedMs: number,
  options: TransferDetailOptions = {}
): string {
  // A queued transfer has no progress of its own to report, and showing "0%"
  // would read as a stall rather than a wait.
  if (options.queued) return "waiting for connection…";

  const parts: string[] = [];

  if (total && total > 0) {
    // Clamp: some servers report a size that the transfer then exceeds.
    const pct = Math.min(100, Math.round((bytes / total) * 100));
    parts.push(`${pct}%`);
  } else {
    parts.push(formatBytes(bytes));
  }

  // WHY the 500ms floor: dividing by a near-zero elapsed time produces an
  // absurd rate in the first frames of a transfer.
  const rate = elapsedMs >= 500 ? bytes / (elapsedMs / 1000) : 0;
  if (rate > 0) {
    parts.push(`${formatBytes(rate)}/s`);
    if (total && total > bytes) {
      parts.push(`${formatCountdown((total - bytes) / rate)} left`);
    }
  }

  return parts.join(" · ");
}
