/**
 * Tests for watcher filtering and file handling logic.
 *
 * WHY separate from integration: The watcher uses chokidar which needs
 * real filesystem events. These unit tests validate the filtering/decision
 * functions in isolation using pure logic.
 */
import { describe, it, expect } from "vitest";
import {
  shouldSkipByHistory,
  shouldSkipByDateFilter,
  shouldSkipBySafetyCutoff,
} from "../main/engine/watcher";

describe("shouldSkipByHistory", () => {
  it("should skip when filename+mtime is in the skip-set", () => {
    // WHY template literal: \0 in a regular string literal followed by digits
    // is parsed as an octal escape. Template literals avoid this ambiguity.
    const skipSet = new Set([`show.mp3\x001700000000`]);
    expect(shouldSkipByHistory("show.mp3", "1700000000", skipSet)).toBe(true);
  });

  it("should not skip when filename+mtime is NOT in the skip-set", () => {
    const skipSet = new Set([`show.mp3\x001700000000`]);
    // Different mtime = file was updated → should process
    expect(shouldSkipByHistory("show.mp3", "1700001111", skipSet)).toBe(false);
  });

  it("should not skip when skip-set is empty", () => {
    const skipSet = new Set<string>();
    expect(shouldSkipByHistory("show.mp3", "1700000000", skipSet)).toBe(false);
  });
});

describe("shouldSkipByDateFilter", () => {
  const pattern =
    "^(?<showPrefix>[A-Za-z]+)(?<year>\\d{4})(?<month>\\d{2})(?<day>\\d{2})\\.mp3$";

  it('should not skip any file when dateFilter is "all"', () => {
    expect(shouldSkipByDateFilter("ITR20200101.mp3", pattern, "all")).toBe(false);
  });

  it('should not skip today\'s file when dateFilter is "today_future"', () => {
    const today = new Date();
    const y = today.getFullYear();
    const m = String(today.getMonth() + 1).padStart(2, "0");
    const d = String(today.getDate()).padStart(2, "0");
    const filename = `ITR${y}${m}${d}.mp3`;
    expect(shouldSkipByDateFilter(filename, pattern, "today_future")).toBe(false);
  });

  it('should skip yesterday\'s file when dateFilter is "today_future"', () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const y = yesterday.getFullYear();
    const m = String(yesterday.getMonth() + 1).padStart(2, "0");
    const d = String(yesterday.getDate()).padStart(2, "0");
    const filename = `ITR${y}${m}${d}.mp3`;
    expect(shouldSkipByDateFilter(filename, pattern, "today_future")).toBe(true);
  });

  it("should not skip when pattern has no date groups (cannot determine date)", () => {
    const noDatePattern = "^.*\\.mp3$";
    expect(shouldSkipByDateFilter("anything.mp3", noDatePattern, "today_future")).toBe(false);
  });

  it('should default to "today_future" when dateFilter is undefined', () => {
    // WHY: The UI defaults to "today_future" via ?? but the config value is
    // undefined until the user explicitly toggles. Both must behave the same.
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const y = yesterday.getFullYear();
    const m = String(yesterday.getMonth() + 1).padStart(2, "0");
    const d = String(yesterday.getDate()).padStart(2, "0");
    const filename = `ITR${y}${m}${d}.mp3`;
    expect(shouldSkipByDateFilter(filename, pattern, undefined)).toBe(true);
  });
});

describe("shouldSkipBySafetyCutoff", () => {
  const pattern =
    "^(?<showPrefix>[A-Za-z]+)(?<year>\\d{4})(?<month>\\d{2})(?<day>\\d{2})\\.mp3$";

  // WHY mock DB: shouldSkipBySafetyCutoff queries release_queue. We use the
  // dbOverride parameter to inject a mock that returns controlled rows.
  const mockProfile = (cutoffMinutes = 5) =>
    ({
      id: 1,
      source: {
        filePattern: pattern,
        safetyCutoffEnabled: true,
        safetyCutoffMinutes: cutoffMinutes,
      },
    }) as any;

  it("should return false when no release is queued", () => {
    const mockDb = {
      prepare: () => ({ get: () => undefined }),
    };
    expect(shouldSkipBySafetyCutoff("ITR20260415.mp3", mockProfile(), mockDb)).toBe(false);
  });

  it("should return true when release is within cutoff window", () => {
    const releaseIn3Min = new Date(Date.now() + 3 * 60_000).toISOString();
    const mockDb = {
      prepare: () => ({ get: () => ({ release_time: releaseIn3Min }) }),
    };
    expect(shouldSkipBySafetyCutoff("ITR20260415.mp3", mockProfile(5), mockDb)).toBe(true);
  });

  it("should return false when release is far enough away", () => {
    const releaseIn30Min = new Date(Date.now() + 30 * 60_000).toISOString();
    const mockDb = {
      prepare: () => ({ get: () => ({ release_time: releaseIn30Min }) }),
    };
    expect(shouldSkipBySafetyCutoff("ITR20260415.mp3", mockProfile(5), mockDb)).toBe(false);
  });

  it("should return false when airdate cannot be extracted", () => {
    const mockDb = {
      prepare: () => ({ get: () => undefined }),
    };
    const profileNoDate = { ...mockProfile(), source: { ...mockProfile().source, filePattern: "^.*\\.mp3$" } };
    expect(shouldSkipBySafetyCutoff("anything.mp3", profileNoDate, mockDb)).toBe(false);
  });
});
