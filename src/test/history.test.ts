/**
 * Tests for the History page's pure helpers (src/shared/history.ts).
 *
 * The collision cases matter most: the Activity page this replaced reported
 * collisions that were not real, which is how a warning gets ignored.
 */
import { describe, it, expect } from "vitest";
import {
  filterHistoryJobs,
  findReleaseCollisions,
  localDayOf,
  plannedReleaseName,
  tagCheckAgreement,
  type HistoryJob,
} from "../shared/history";
import type { IShowProfile } from "../shared/types";

/** A local-time timestamp, so day filtering is the same in any timezone. */
const localAt = (y: number, m: number, d: number, hh = 12): string =>
  new Date(y, m - 1, d, hh, 0, 0).toISOString();

const job = (over: Partial<HistoryJob> = {}): HistoryJob => ({
  id: 1,
  profileId: 1,
  profileName: "Music To You",
  filename: "MTY_20261117.wav",
  durationSeconds: 4,
  status: "completed",
  timestamp: localAt(2026, 11, 17),
  ...over,
});

const profile = (over: Record<string, unknown> = {}): IShowProfile =>
  ({
    id: 1,
    name: "Music To You",
    active: true,
    source: { type: "ftp", filePattern: "^(?<show>[A-Z]+)_(?<year>\\d{4})(?<month>\\d{2})(?<day>\\d{2})\\.wav$" },
    metadata: { renaming: { releaseTemplate: "{show}-{month}{day}" } },
    ...over,
  }) as unknown as IShowProfile;

describe("filterHistoryJobs", () => {
  const jobs = [
    job({ id: 1 }),
    job({ id: 2, profileId: 2, profileName: "Midday Point", filename: "TP_20261117.wav" }),
    job({ id: 3, status: "failed", timestamp: localAt(2026, 11, 18) }),
  ];

  it("returns everything for an empty filter, in the same order", () => {
    expect(filterHistoryJobs(jobs, {}).map((j) => j.id)).toEqual([1, 2, 3]);
  });

  it("filters by show, by result and by day", () => {
    expect(filterHistoryJobs(jobs, { profileId: 2 }).map((j) => j.id)).toEqual([2]);
    expect(filterHistoryJobs(jobs, { status: "failed" }).map((j) => j.id)).toEqual([3]);
    expect(filterHistoryJobs(jobs, { day: "2026-11-17" }).map((j) => j.id)).toEqual([1, 2]);
  });

  it("matches text against the filename or the show name, ignoring case", () => {
    expect(filterHistoryJobs(jobs, { text: "tp_2026" }).map((j) => j.id)).toEqual([2]);
    expect(filterHistoryJobs(jobs, { text: "MIDDAY" }).map((j) => j.id)).toEqual([2]);
    expect(filterHistoryJobs(jobs, { text: "   " }).length).toBe(3);
  });

  it("combines filters: all must hold", () => {
    expect(filterHistoryJobs(jobs, { profileId: 1, status: "failed" }).map((j) => j.id)).toEqual([3]);
    expect(filterHistoryJobs(jobs, { profileId: 2, status: "failed" })).toEqual([]);
  });

  it("uses the operator's local day, not the UTC date in the timestamp", () => {
    // 11 pm local on the 17th is already the 18th in UTC for US timezones.
    const late = job({ id: 9, timestamp: localAt(2026, 11, 17, 23) });
    expect(filterHistoryJobs([late], { day: "2026-11-17" }).length).toBe(1);
    expect(localDayOf("not a date")).toBe("");
  });
});

describe("tagCheckAgreement", () => {
  it("agrees when the check and the operator said the same", () => {
    expect(tagCheckAgreement("pass", "approved")).toBe("agreed");
    expect(tagCheckAgreement("flag", "rejected")).toBe("agreed");
  });

  it("calls it missed when the check passed something the operator rejected", () => {
    // The case that matters most before trusting auto-approve.
    expect(tagCheckAgreement("pass", "rejected")).toBe("missed");
  });

  it("calls it overruled when the operator approved something the check flagged", () => {
    expect(tagCheckAgreement("flag", "approved")).toBe("overruled");
  });

  it("marks auto-approved promos as unattended: nobody listened", () => {
    expect(tagCheckAgreement("pass", "auto_approved")).toBe("unattended");
  });

  it("treats pending and anything unrecognised as open, never as a verdict", () => {
    expect(tagCheckAgreement("flag", "pending")).toBe("open");
    expect(tagCheckAgreement("pass", "something-new")).toBe("open");
  });
});

describe("plannedReleaseName", () => {
  it("fills the rename rule from the filename", () => {
    expect(plannedReleaseName(job(), profile())).toEqual({ name: "MTY-1117", fileDate: "2026-11-17" });
  });

  it("returns null when the show is not renamed, or the name does not match", () => {
    expect(plannedReleaseName(job(), profile({ metadata: {} }))).toBeNull();
    expect(plannedReleaseName(job({ filename: "random.wav" }), profile())).toBeNull();
    expect(plannedReleaseName(job(), null)).toBeNull();
  });

  it("survives a broken filename pattern", () => {
    const broken = profile({ source: { type: "ftp", filePattern: "(((" } });
    expect(plannedReleaseName(job(), broken)).toBeNull();
  });
});

describe("findReleaseCollisions", () => {
  // Two shows whose rename rules produce the same release name.
  const fixedName = { metadata: { renaming: { releaseTemplate: "PROMO-{month}{day}" } } };
  const showA = profile({ id: 1, ...fixedName });
  const showB = profile({ id: 2, name: "Midday Point", ...fixedName });

  it("reports two different files that rename to the same name for the same date", () => {
    const found = findReleaseCollisions(
      [job({ id: 1, profileId: 1 }), job({ id: 2, profileId: 2, filename: "TP_20261117.wav" })],
      [showA, showB]
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ releaseName: "PROMO-1117", fileDate: "2026-11-17" });
    expect(found[0].jobs.map((j) => j.id)).toEqual([1, 2]);
  });

  it("does not report files for different dates", () => {
    const found = findReleaseCollisions(
      [job({ id: 1 }), job({ id: 2, filename: "MTY_20261118.wav" })],
      [showA]
    );
    expect(found).toEqual([]);
  });

  it("does not report shows that have no rename rule", () => {
    // The old page lumped every such job under one heading and called them
    // all collisions with each other, across unrelated shows.
    const plain = profile({ id: 1, metadata: {} });
    const plain2 = profile({ id: 2, metadata: {} });
    const found = findReleaseCollisions(
      [job({ id: 1, profileId: 1 }), job({ id: 2, profileId: 2, filename: "TP_20261117.wav" })],
      [plain, plain2]
    );
    expect(found).toEqual([]);
  });

  it("does not report the same file processed twice", () => {
    // A retry or re-download is not a collision with itself.
    expect(findReleaseCollisions([job({ id: 1 }), job({ id: 2 })], [showA])).toEqual([]);
  });

  it("does not report continuously-updated shows", () => {
    // News is re-processed into the same slot all day, on purpose.
    const news = profile({
      id: 1,
      ...fixedName,
      source: { type: "ftp", forceRedownload: true, filePattern: showA.source.filePattern },
    });
    const found = findReleaseCollisions(
      [job({ id: 1 }), job({ id: 2, filename: "NET_20261117.wav" })],
      [news]
    );
    expect(found).toEqual([]);
  });

  it("ignores jobs whose show no longer exists", () => {
    expect(findReleaseCollisions([job({ profileId: 99 })], [showA])).toEqual([]);
  });
});
