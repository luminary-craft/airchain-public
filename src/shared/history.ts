/**
 * History — pure helpers behind the History page (and the collision warning
 * on To Do). No I/O, so every rule here is unit tested.
 *
 * The History page answers "what happened?", where To Do answers "what needs
 * me now?". It replaced the old Activity page, which showed only the last ten
 * jobs and was organised around release-name collisions.
 */
import type { IJob, IShowProfile } from "./types";

/** A job with its show's name attached, as the History page lists it. */
export interface HistoryJob extends IJob {
  profileName: string;
}

export interface HistoryJobFilter {
  /** Only this show; null/undefined = all shows. */
  profileId?: number | null;
  /** Only this result ("completed", "failed", ...); empty = all. */
  status?: string | null;
  /** Case-insensitive text matched against the filename and show name. */
  text?: string | null;
  /** Only jobs processed on this LOCAL day, YYYY-MM-DD; empty = all days. */
  day?: string | null;
}

/** Local calendar day (YYYY-MM-DD) of an ISO timestamp; "" if it cannot be parsed. */
export const localDayOf = (isoTimestamp: string): string => {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * Narrows the job list by the page's filters. Filters combine (AND); an empty
 * filter leaves everything in. Order is preserved.
 *
 * WHY the day is compared in LOCAL time: job timestamps are stored in UTC, so
 * an evening job in Central time carries tomorrow's UTC date. The operator
 * asking for "Tuesday" means their Tuesday.
 */
export const filterHistoryJobs = (jobs: HistoryJob[], filter: HistoryJobFilter): HistoryJob[] => {
  const text = (filter.text ?? "").trim().toLowerCase();
  return jobs.filter((job) => {
    if (filter.profileId != null && job.profileId !== filter.profileId) return false;
    if (filter.status && job.status !== filter.status) return false;
    if (filter.day && localDayOf(job.timestamp) !== filter.day) return false;
    if (text) {
      const haystack = `${job.filename} ${job.profileName}`.toLowerCase();
      if (!haystack.includes(text)) return false;
    }
    return true;
  });
};

/**
 * How the automatic tag check and the operator compare on one promo.
 *
 *   agreed       both said the same thing
 *   missed       the check PASSED it, the operator REJECTED it. The check
 *                missed a real problem: the most important case to study.
 *   overruled    the check FLAGGED it, the operator approved it anyway. Either
 *                a false alarm, or a judgement call the operator accepted.
 *   unattended   released on the check's word alone (auto-approve); nobody
 *                listened, so there is nothing to compare.
 *   closed       removed, or replaced by a newer copy, before anyone judged
 *                the mix; there is nothing to compare.
 *   open         still waiting for the operator.
 */
export type TagCheckAgreement = "agreed" | "missed" | "overruled" | "unattended" | "closed" | "open";

/**
 * @param verdict - The check's verdict: "pass" or "flag".
 * @param outcome - What finally happened: auto_approved, pending,
 *   approved, rejected, removed, replaced.
 * @returns The comparison; anything unrecognised is "open" rather than a guess.
 */
export const tagCheckAgreement = (verdict: string, outcome: string): TagCheckAgreement => {
  if (outcome === "auto_approved") return "unattended";
  if (outcome === "approved") return verdict === "pass" ? "agreed" : "overruled";
  if (outcome === "rejected") return verdict === "flag" ? "agreed" : "missed";
  if (outcome === "removed" || outcome === "replaced") return "closed";
  return "open";
};

/** The name a job's file will be released under, or null when it is not renamed. */
export const plannedReleaseName = (
  job: Pick<IJob, "filename">,
  profile: IShowProfile | null | undefined
): { name: string; fileDate: string | null } | null => {
  try {
    const template = profile?.metadata?.renaming?.releaseTemplate;
    const pattern = profile?.source?.filePattern;
    if (!template || !pattern) return null;

    const base = job.filename.split(/[/\\]/).pop() || job.filename;
    const groups = new RegExp(pattern).exec(base)?.groups;
    if (!groups) return null;

    const tokens: Record<string, string> = { ...groups, filename: base.replace(/\.[^/.]+$/, "") };
    const name = template.replace(/\{(\w+)\}/g, (_full: string, token: string) => {
      const val = tokens[token];
      return typeof val === "string" && val.length > 0 ? val : `{${token}}`;
    });
    const fileDate =
      tokens.year && tokens.month && tokens.day ? `${tokens.year}-${tokens.month}-${tokens.day}` : null;
    return { name, fileDate };
  } catch {
    // A bad pattern in one profile must not break the whole page.
    return null;
  }
};

export interface ReleaseCollision {
  /** The release filename more than one file would be written to. */
  releaseName: string;
  /** The date in the files' names, or null when they carry none. */
  fileDate: string | null;
  jobs: HistoryJob[];
}

/**
 * Finds files that would overwrite each other on release: two or more
 * DIFFERENT source files that rename to the same release filename for the
 * same file date.
 *
 * Three rules, each fixing a way the old Activity page cried wolf:
 *  - A show with no rename rule is skipped. The old page filed every such job
 *    under one shared "(No release rename)" heading and then reported the lot
 *    as colliding with each other, across unrelated shows.
 *  - Continuously-updated shows (news) are skipped: re-processing the same
 *    slot all day is what they are for, and the release queue replaces the
 *    older file on purpose.
 *  - The same source file processed twice (a retry or re-download) is not a
 *    collision with itself.
 *
 * @param jobs - Jobs to examine (any order).
 * @param profiles - All profiles, to find each job's rename rule.
 * @returns One entry per clashing release name and file date; empty if none.
 */
export const findReleaseCollisions = (
  jobs: HistoryJob[],
  profiles: IShowProfile[]
): ReleaseCollision[] => {
  const byId = new Map<number, IShowProfile>(profiles.map((p) => [p.id, p]));
  const groups = new Map<string, ReleaseCollision>();

  for (const job of jobs) {
    const profile = byId.get(job.profileId);
    if (!profile) continue;
    if (profile.source?.forceRedownload || profile.source?.watchForChanges) continue;

    const planned = plannedReleaseName(job, profile);
    if (!planned) continue;

    const key = `${planned.name}\u0000${planned.fileDate ?? ""}`;
    const group = groups.get(key) ?? { releaseName: planned.name, fileDate: planned.fileDate, jobs: [] };
    group.jobs.push(job);
    groups.set(key, group);
  }

  const baseName = (f: string): string => f.split(/[/\\]/).pop() || f;
  return Array.from(groups.values()).filter(
    (g) => new Set(g.jobs.map((j) => baseName(j.filename))).size > 1
  );
};
