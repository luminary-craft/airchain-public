/**
 * Weather finalize pipeline: process → tag → deliver → log.
 *
 * Dependencies are injected so tests can exercise every failure contract
 * without FFmpeg, the filesystem, or a database. weatherHandlers
 * wires the real implementations.
 */
import type { WeatherFinalizeRequest, WeatherFinalizeResult } from "../../../shared/weatherTypes";

export interface FinalizeDeps {
  processFile: (input: string, output: string, /* synthetic profile built by caller */ profile: unknown)
    => Promise<{ success: boolean; durationSeconds: number; error?: string }>;
  injectMetadata: (input: string, output: string, bext: unknown, cart: unknown, additional: unknown) => void;
  fileExists: (p: string) => boolean;
  /** Throws on failure (share offline, permissions). */
  copyToDestination: (from: string, to: string) => void;
  /** Throws on failure. */
  insertDelivery: (row: {
    daypartKey: string; daypartDate: string; scriptText: string;
    deliveredPath: string; durationSeconds: number | null;
  }) => void;
  removeTemp: (p: string) => void;
  tempPathFor: (kind: "render" | "tagged") => string;
  /** path.join in production; keeps this module free of node imports for tests. */
  joinPath: (dir: string, filename: string) => string;
  settings: { destinationPath: string; filenameTemplate: string };
}

export interface FinalizeResponse {
  success: boolean;
  data?: WeatherFinalizeResult;
  error?: string;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Tokens: {YYYYMMDD}, {daypart}, {DOTW} — the weekday of the COVERED date
 *  (noon anchor avoids DST edges), so a Friday pre-record for Saturday is
 *  named Saturday. */
const applyFilenameTemplate = (template: string, daypartKey: string, date: string): string =>
  template
    .replace("{YYYYMMDD}", date.replace(/-/g, ""))
    .replace("{daypart}", daypartKey)
    .replace("{DOTW}", DAY_NAMES[new Date(`${date}T12:00:00`).getDay()]);

export const finalizeWeather = async (
  req: WeatherFinalizeRequest,
  deps: FinalizeDeps
): Promise<FinalizeResponse> => {
  if (!deps.settings.destinationPath) {
    return { success: false, error: "No delivery folder configured — set one in Weather settings." };
  }
  if (!deps.fileExists(req.takePath)) {
    return { success: false, error: `Take file missing: ${req.takePath}` };
  }

  // 1) FFmpeg broadcast preset → WAV render. Caller builds the synthetic
  //    profile (audio preset + WAV 16/44.1 export) — see weatherHandlers.
  const renderedPath = deps.tempPathFor("render");
  const result = await deps.processFile(req.takePath, renderedPath, undefined);
  if (!result.success) {
    return { success: false, error: `Audio processing failed: ${result.error}` };
  }

  // 2) BEXT + CART with the (user-editable) daypart start/expiry.
  const taggedPath = deps.tempPathFor("tagged");
  deps.injectMetadata(
    renderedPath,
    taggedPath,
    { description: req.metadata.title, originator: "Airchain weather recorder", originationDate: req.daypart.date },
    {
      title: req.metadata.title, artist: req.metadata.artist, cutId: req.metadata.cutId,
      category: req.metadata.category, startDate: req.metadata.startDate, startTime: req.metadata.startTime,
      endDate: req.metadata.endDate, endTime: req.metadata.endTime,
    },
    { comment: `Weather ${req.daypart.key} ${req.daypart.date}` }
  );

  // 3) Deliver. Copy failure keeps every temp file for retry.
  const filename = applyFilenameTemplate(deps.settings.filenameTemplate, req.daypart.key, req.daypart.date);
  const deliveredPath = deps.joinPath(deps.settings.destinationPath, filename);
  try {
    deps.copyToDestination(taggedPath, deliveredPath);
  } catch (copyErr) {
    return {
      success: false,
      error: `Delivery failed (${copyErr instanceof Error ? copyErr.message : copyErr}). ` +
        `Processed file kept at ${taggedPath} — fix the destination and retry.`,
    };
  }

  // 4) Log. Copy already succeeded, so a DB failure must NOT fail the call —
  //    loggedOk:false makes the UI warn (otherwise another announcer
  //    may redo the daypart).
  let loggedOk = true;
  try {
    deps.insertDelivery({
      daypartKey: req.daypart.key, daypartDate: req.daypart.date, scriptText: req.script,
      deliveredPath, durationSeconds: result.durationSeconds || null,
    });
  } catch {
    loggedOk = false;
  }

  // Success: best-effort temp cleanup.
  for (const p of [req.takePath, renderedPath, taggedPath]) {
    try { deps.removeTemp(p); } catch { /* best-effort */ }
  }

  return { success: true, data: { deliveredPath, durationSeconds: result.durationSeconds, loggedOk } };
};
