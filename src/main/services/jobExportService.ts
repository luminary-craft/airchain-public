/**
 * Job Export Service - CSV export utilities.
 *
 * WHY: CSV export is used both by the renderer (manual export) and by background
 * jobs (daily auto-export). Centralizing the logic avoids drift and keeps
 * formatting consistent.
 */
import fs from "node:fs";
import path from "node:path";
import { getAllJobs, getJobsWithinLastDays } from "../database/repositories/jobRepo";

export interface ExportJobsCsvOptions {
  filePath: string;
  lastNDays?: number;
  limit?: number;
}

export interface ExportJobsCsvResult {
  rows: number;
}

/**
 * Exports jobs to a CSV file.
 *
 * Notes:
 * - CSV is Excel-friendly (comma-separated, quoted cells when needed)
 * - Writes synchronously to keep behavior deterministic (small files)
 *
 * @param options - CSV export options
 * @returns number of rows written
 */
export const exportJobsCsvToFile = (options: ExportJobsCsvOptions): ExportJobsCsvResult => {
  // WHY: We want a clear error instead of silently writing to an empty path.
  if (!options?.filePath || typeof options.filePath !== "string") {
    throw new Error("Missing filePath");
  }

  const limit = Number.isFinite(options.limit) && (options.limit as number) > 0 ? Math.floor(options.limit as number) : 5000;

  // WHY: Auto export is typically for daily logging, so bounding is critical.
  const jobs = options.lastNDays
    ? getJobsWithinLastDays(options.lastNDays, limit)
    : getAllJobs(limit);

  // WHY: Ensure the parent directory exists for unattended scheduled exports.
  const dir = path.dirname(options.filePath);
  if (dir && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // WHY: Keep CSV simple and compatible with Excel.
  const header = [
    "id",
    "profileId",
    "filename",
    "status",
    "timestamp",
    "durationSeconds",
    "errorMessage",
  ];

  const escape = (v: unknown): string => {
    const s = String(v ?? "");
    if (s.includes(",") || s.includes("\n") || s.includes('"')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const lines = [header.join(",")];
  for (const j of jobs) {
    lines.push(
      [
        j.id,
        j.profileId,
        j.filename,
        j.status,
        j.timestamp,
        j.durationSeconds ?? "",
        j.errorMessage ?? "",
      ]
        .map(escape)
        .join(",")
    );
  }

  fs.writeFileSync(options.filePath, lines.join("\n"), "utf8");
  return { rows: jobs.length };
};
