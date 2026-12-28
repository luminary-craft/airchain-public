/**
 * Tests for shared date-extraction utility in fileTokenUtils.
 *
 * WHY: extractFilenameDate is used by both the watcher (date filtering)
 * and the FTP poller (today+future filtering). Getting the Date output
 * wrong means files are incorrectly skipped or processed.
 */
import { describe, it, expect } from "vitest";
import {
  parseFilenameTokens,
  extractAirdate,
  extractFilenameDate,
  buildTokenMap,
  applyTemplate,
} from "../main/engine/fileTokenUtils";

describe("extractFilenameDate", () => {
  const pattern =
    "^(?<showPrefix>[A-Za-z]+)(?<year>\\d{4})(?<month>\\d{2})(?<day>\\d{2})\\.mp3$";

  it("should return a Date at local midnight for a valid filename", () => {
    const result = extractFilenameDate("ITR20260415.mp3", pattern);
    expect(result).toBeInstanceOf(Date);
    expect(result!.getFullYear()).toBe(2026);
    expect(result!.getMonth()).toBe(3); // April = 3
    expect(result!.getDate()).toBe(15);
  });

  it("should handle 2-digit year patterns", () => {
    const yyPattern =
      "^(?<showPrefix>[A-Za-z]+)_(?<month>\\d{2})(?<day>\\d{2})(?<year>\\d{2})\\.wav$";
    const result = extractFilenameDate("ShowName_041526.wav", yyPattern);
    expect(result).toBeInstanceOf(Date);
    expect(result!.getFullYear()).toBe(2026);
    expect(result!.getMonth()).toBe(3);
    expect(result!.getDate()).toBe(15);
  });

  it("should return null for non-matching filename", () => {
    const result = extractFilenameDate("random_file.txt", pattern);
    expect(result).toBeNull();
  });

  it("should return null for empty pattern", () => {
    const result = extractFilenameDate("ITR20260415.mp3", "");
    expect(result).toBeNull();
  });

  it("should return null for pattern without date groups", () => {
    const noDatePattern = "^(?<showPrefix>[A-Za-z]+)\\d+\\.mp3$";
    const result = extractFilenameDate("ITR12345.mp3", noDatePattern);
    expect(result).toBeNull();
  });
});

/**
 * dayOfWeek tokens are computed in buildTokenMap from year/month/day groups and
 * feed both the release filename template and the live MetadataTab preview.
 * These tests pin the derivation rules so future token work can't silently drop
 * them — users have begun embedding {dayOfWeek} in release filenames.
 */
describe("buildTokenMap dayOfWeek tokens", () => {
  const pattern =
    "^(?<showPrefix>[A-Za-z]+)(?<year>\\d{4})(?<month>\\d{2})(?<day>\\d{2})\\.mp3$";

  it("derives long and short dayOfWeek from year/month/day groups", () => {
    // 2026-04-15 is a Wednesday (sanity: April 15 2026).
    const match = parseFilenameTokens("ITR20260415.mp3", pattern);
    const tokens = buildTokenMap(match, "ITR20260415", { showName: "ITR" });

    expect(tokens.dayOfWeek).toBe("Wednesday");
    expect(tokens.dayOfWeekShort).toBe("Wed");
  });

  it("expands 2-digit year before computing dayOfWeek", () => {
    const yyPattern =
      "^(?<showPrefix>[A-Za-z]+)_(?<month>\\d{2})(?<day>\\d{2})(?<year>\\d{2})\\.wav$";
    const match = parseFilenameTokens("ShowName_041326.wav", yyPattern);
    const tokens = buildTokenMap(match, "ShowName_041326", { showName: "Show" });

    // 2026-04-13 is a Monday.
    expect(tokens.dayOfWeek).toBe("Monday");
    expect(tokens.dayOfWeekShort).toBe("Mon");
  });

  it("returns empty strings when year/month/day groups are missing", () => {
    const noDatePattern = "^(?<showPrefix>[A-Za-z]+)\\d+\\.mp3$";
    const match = parseFilenameTokens("ITR12345.mp3", noDatePattern);
    const tokens = buildTokenMap(match, "ITR12345", { showName: "ITR" });

    expect(tokens.dayOfWeek).toBe("");
    expect(tokens.dayOfWeekShort).toBe("");
  });

  it("substitutes dayOfWeek into release filename templates", () => {
    const match = parseFilenameTokens("ITR20260415.mp3", pattern);
    const tokens = buildTokenMap(match, "ITR20260415", { showName: "InTuneRadio" });

    const result = applyTemplate("{showName}_{dayOfWeek}_{year}{month}{day}", tokens);
    expect(result).toBe("InTuneRadio_Wednesday_20260415");
  });
});
