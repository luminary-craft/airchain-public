/**
 * Tests for the Diagnose panel's day-scoping helper.
 *
 * WHY this exists: the diagnostic panel's download_history section was
 * profile-wide while sitting under a day-specific heading, so an operator
 * looking at a day with no file saw twenty unrelated filenames and concluded
 * files HAD been downloaded for that day. Scoping by airdate — not by
 * downloaded_at, which is days earlier than the airdate for pre-delivered
 * shows — is what makes the section answer the question actually being asked.
 */
import { describe, it, expect } from "vitest";
import { filterHistoryByAirdate, type DownloadHistoryRow } from "../main/ipc/dayDiagnostics";

/** Real-world pattern from the "The Talk Arena Redux" profile. */
const TTA_PATTERN = "^(?<year>\\d{4})-(?<month>\\d{2})-(?<day>\\d{2})_TTA\\.wav$";

const row = (
  remote_filename: string,
  downloaded_at = "2026-07-24 12:01:00"
): DownloadHistoryRow => ({
  remote_filename,
  remote_mtime: "2026-07-24T12:00:00.000Z",
  source_type: "main",
  downloaded_at,
});

describe("filterHistoryByAirdate", () => {
  it("keeps only rows whose parsed airdate is the requested day", () => {
    const rows = [row("2026-07-27_TTA.wav"), row("2026-07-30_TTA.wav"), row("2026-07-31_TTA.wav")];

    expect(filterHistoryByAirdate(rows, TTA_PATTERN, "2026-07-30")).toEqual([
      row("2026-07-30_TTA.wav"),
    ]);
  });

  it("returns empty for a day that was never downloaded — the reported bug", () => {
    // The 28th and 29th never arrived; the panel must show nothing for them
    // even though the profile has plenty of other download history.
    const rows = [row("2026-07-27_TTA.wav"), row("2026-07-30_TTA.wav"), row("2026-07-31_TTA.wav")];

    expect(filterHistoryByAirdate(rows, TTA_PATTERN, "2026-07-28")).toEqual([]);
    expect(filterHistoryByAirdate(rows, TTA_PATTERN, "2026-07-29")).toEqual([]);
  });

  it("scopes by airdate, not by download date", () => {
    // The file for the 30th was downloaded on the 24th. Asking about the 24th
    // must NOT return it, and asking about the 30th MUST.
    const rows = [row("2026-07-30_TTA.wav", "2026-07-24 12:02:26")];

    expect(filterHistoryByAirdate(rows, TTA_PATTERN, "2026-07-24")).toEqual([]);
    expect(filterHistoryByAirdate(rows, TTA_PATTERN, "2026-07-30")).toHaveLength(1);
  });

  it("keeps every re-download of the same airdate", () => {
    // Re-downloads produce multiple rows for one airdate; each is evidence.
    const rows = [
      row("2026-07-30_TTA.wav", "2026-07-24 12:02:26"),
      row("2026-07-30_TTA.wav", "2026-07-25 12:02:26"),
    ];

    expect(filterHistoryByAirdate(rows, TTA_PATTERN, "2026-07-30")).toHaveLength(2);
  });

  it("excludes filenames that do not match the profile pattern", () => {
    // A file whose airdate can't be determined must not be claimed for the day.
    const rows = [row("TheTalkArena.wav"), row("2026-07-30_TTA.WAV")];

    expect(filterHistoryByAirdate(rows, TTA_PATTERN, "2026-07-30")).toEqual([]);
  });

  it("normalises non-padded date tokens", () => {
    // A user-written regex may capture "7" rather than "07"; extractAirdate
    // pads it, so the comparison must still land on 2026-07-08.
    const loose = "^SHOW_(?<year>\\d{4})-(?<month>\\d{1,2})-(?<day>\\d{1,2})\\.wav$";
    const rows = [row("SHOW_2026-7-8.wav")];

    expect(filterHistoryByAirdate(rows, loose, "2026-07-08")).toHaveLength(1);
  });

  it("returns empty rather than throwing on an invalid or empty pattern", () => {
    // A broken regex must never take down the diagnostic panel.
    const rows = [row("2026-07-30_TTA.wav")];

    expect(filterHistoryByAirdate(rows, "([unclosed", "2026-07-30")).toEqual([]);
    expect(filterHistoryByAirdate(rows, "", "2026-07-30")).toEqual([]);
  });

  it("handles an empty history list", () => {
    expect(filterHistoryByAirdate([], TTA_PATTERN, "2026-07-30")).toEqual([]);
  });
});
