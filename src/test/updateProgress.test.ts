/**
 * Tests for the update download's progress reporting and re-check guard.
 *
 * Both rules come from one real afternoon (0.2.11, Nov 2026): the panel showed
 * "98%" for many minutes while 118 MB of a 317 MB installer was still to come,
 * and pressing Check Now reset it to 0% even though the same download carried
 * on underneath. To the operator it looked hung, then looked restarted.
 */
import { describe, it, expect } from "vitest";
import { resolveDownloadProgress, shouldStartUpdateCheck } from "../main/services/updateProgress";

const MB = 1024 * 1024;

describe("resolveDownloadProgress", () => {
  it("reports what is actually on disk, not the library's percentage", () => {
    // The real case: library said 98, the partial file was 192 of 317 MB.
    const p = resolveDownloadProgress({ libraryPercent: 98, bytesOnDisk: 192 * MB, totalBytes: 317 * MB });
    // 60.6% rounds DOWN: progress must never be overstated.
    expect(p.percent).toBe(60);
    expect(p.downloadedMb).toBe(192);
    expect(p.totalMb).toBe(317);
  });

  it("never shows 100% while the download is still running", () => {
    // 100 is reserved for "downloaded and verified"; a full-size partial file
    // may still be being checked.
    const p = resolveDownloadProgress({ libraryPercent: 100, bytesOnDisk: 317 * MB, totalBytes: 317 * MB });
    expect(p.percent).toBe(99);
  });

  it("falls back to the library's percentage when the file cannot be measured", () => {
    for (const bytesOnDisk of [null, undefined]) {
      const p = resolveDownloadProgress({ libraryPercent: 42.4, bytesOnDisk, totalBytes: 317 * MB });
      expect(p).toEqual({ percent: 42, downloadedMb: null, totalMb: 317 });
    }
    expect(resolveDownloadProgress({ libraryPercent: 42, bytesOnDisk: 5 * MB, totalBytes: null })).toEqual({
      percent: 42,
      downloadedMb: null,
      totalMb: null,
    });
  });

  it("reports nothing rather than a guess when neither source is usable", () => {
    expect(resolveDownloadProgress({ libraryPercent: null, bytesOnDisk: null, totalBytes: null })).toEqual({
      percent: null,
      downloadedMb: null,
      totalMb: null,
    });
  });

  it("tolerates nonsense inputs", () => {
    const p = resolveDownloadProgress({ libraryPercent: Number.NaN, bytesOnDisk: -5, totalBytes: 0 });
    expect(p.percent).toBeNull();
    // A partial file larger than the expected total must not exceed 99.
    expect(resolveDownloadProgress({ libraryPercent: 10, bytesOnDisk: 400 * MB, totalBytes: 317 * MB }).percent).toBe(99);
  });
});

describe("shouldStartUpdateCheck", () => {
  it("refuses while a download is in progress", () => {
    // A re-check cannot speed up or restart the download; all it did was reset
    // the progress shown to the operator.
    expect(shouldStartUpdateCheck("downloading")).toBe(false);
  });

  it("refuses while a check is already running", () => {
    expect(shouldStartUpdateCheck("checking")).toBe(false);
  });

  it("allows a check in every other state", () => {
    // "ready" included: a newer release may have been published since.
    for (const state of ["idle", "ready", "error"] as const) {
      expect(shouldStartUpdateCheck(state)).toBe(true);
    }
  });
});
