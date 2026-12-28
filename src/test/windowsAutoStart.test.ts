/**
 * Tests for Windows Run-key command construction.
 *
 * WHY this exists, and why it is not left to Electron: app.setLoginItemSettings()
 * writes the executable path UNQUOTED. With a path containing a space —
 * "C:\Users\Jane Doe\..." — plus a trailing --hidden argument, Windows
 * cannot tell where the path ends and silently does not launch the app at logon.
 *
 * That was verified on real hardware: with the value unquoted the app never
 * started (no "--hidden" launch in the log, process start 5m41s after logon,
 * i.e. a manual launch); with the identical value quoted it started 76s after
 * logon and logged the --hidden marker. One variable changed.
 *
 * Quoting is therefore not cosmetic — it is the difference between an air
 * machine coming back after a reboot and silently not.
 */
import { describe, it, expect } from "vitest";
import { buildRunCommand, isRunCommandFor } from "../main/services/windowsAutoStart";

const EXE = "C:\\Users\\Jane Doe\\AppData\\Local\\Programs\\Airchain\\Airchain.exe";

describe("buildRunCommand", () => {
  it("quotes the executable and appends arguments", () => {
    expect(buildRunCommand(EXE, ["--hidden"])).toBe(`"${EXE}" --hidden`);
  });

  it("quotes the executable even with no arguments", () => {
    // Always quoting keeps one code path and cannot regress into the bug.
    expect(buildRunCommand(EXE, [])).toBe(`"${EXE}"`);
  });

  it("quotes the executable even when the path has no spaces", () => {
    expect(buildRunCommand("C:\\app\\a.exe", ["--hidden"])).toBe('"C:\\app\\a.exe" --hidden');
  });

  it("quotes arguments that contain spaces", () => {
    expect(buildRunCommand(EXE, ["--profile", "Air Machine"])).toBe(
      `"${EXE}" --profile "Air Machine"`
    );
  });

  it("leaves simple arguments unquoted", () => {
    expect(buildRunCommand(EXE, ["--hidden", "--verbose"])).toBe(`"${EXE}" --hidden --verbose`);
  });

  it("throws on an empty executable path", () => {
    // A silently-empty command would register a Run entry that does nothing.
    expect(() => buildRunCommand("", ["--hidden"])).toThrow();
  });
});

describe("isRunCommandFor", () => {
  it("recognises a correctly quoted value", () => {
    expect(isRunCommandFor(`"${EXE}" --hidden`, EXE)).toBe(true);
  });

  it("recognises a legacy unquoted value", () => {
    // Entries written by the old Electron path must still read as "registered",
    // otherwise the UI reports OFF and the operator toggles pointlessly.
    expect(isRunCommandFor(`${EXE} --hidden`, EXE)).toBe(true);
  });

  it("recognises a value with no arguments", () => {
    expect(isRunCommandFor(`"${EXE}"`, EXE)).toBe(true);
  });

  it("compares case-insensitively", () => {
    // Windows paths are case-insensitive; the registry may hold either casing.
    expect(isRunCommandFor(`"${EXE.toUpperCase()}" --hidden`, EXE)).toBe(true);
  });

  it("rejects a value pointing at a different executable", () => {
    // Guards against reporting "registered" for a stale entry left by an
    // install in a different location.
    expect(isRunCommandFor('"C:\\Other\\Thing.exe" --hidden', EXE)).toBe(false);
  });

  it("returns false for missing or empty values", () => {
    expect(isRunCommandFor(null, EXE)).toBe(false);
    expect(isRunCommandFor("", EXE)).toBe(false);
    expect(isRunCommandFor("   ", EXE)).toBe(false);
  });

  it("round-trips whatever buildRunCommand produces", () => {
    // The two must agree, or the app writes a value it then fails to recognise.
    expect(isRunCommandFor(buildRunCommand(EXE, ["--hidden"]), EXE)).toBe(true);
    expect(isRunCommandFor(buildRunCommand(EXE, []), EXE)).toBe(true);
  });
});
