/**
 * Tests for the iMediaTouch binary .OUT file parser.
 *
 * Uses a small made-up log built by fixtures/makeOutFile.ts.
 * The parser reads dBase/FoxPro-variant binary files produced by iMediaTouch OnAir.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { IMediaTouchParser } from "../main/services/parsers/iMediaTouchParser";
import { makeOutFile } from "./fixtures/makeOutFile";

describe("IMediaTouchParser", () => {
  const parser = new IMediaTouchParser();

  describe("metadata", () => {
    it("reports correct system name and extensions", () => {
      expect(parser.systemName).toBe("iMediaTouch");
      expect(parser.fileExtensions).toEqual([".OUT"]);
    });
  });

  describe("parseDateFromFilename", () => {
    it("parses YYMMDD.OUT to YYYY-MM-DD", () => {
      expect(parser.parseDateFromFilename("260102.OUT")).toBe("2026-01-02");
    });

    it("handles 2-digit year in 2000s", () => {
      expect(parser.parseDateFromFilename("990115.OUT")).toBe("2099-01-15");
    });

    it("returns null for non-matching filenames", () => {
      expect(parser.parseDateFromFilename("readme.txt")).toBeNull();
      expect(parser.parseDateFromFilename("abc.OUT")).toBeNull();
    });

    it("returns null for filenames with extra digits", () => {
      expect(parser.parseDateFromFilename("2601021.OUT")).toBeNull();
    });

    it("handles full path, not just basename", () => {
      expect(parser.parseDateFromFilename("/logs/260102.OUT")).toBe(
        "2026-01-02"
      );
    });
  });

  describe.each([
    ["field layout read from the header", true],
    ["built-in layout when the header is unreadable", false],
  ])("parseFile (made-up log, %s)", (_label, withHeader) => {
    let dir: string;
    let file: string;

    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "airchain-out-"));
      file = path.join(dir, "260102.OUT");
      fs.writeFileSync(
        file,
        makeOutFile(
          [
            // Runs just before midnight, so it belongs to the previous day.
            { ID: "XX0001", TITLE: "Example Song", ARTIST: "Example Artist", CTYPE: "MUS", SCHED_TIME: "23:57:00", SCHED_DUR: "02:28", RUN_DATE: "260101", RUN_TIME: "23:57:57", RUN_DUR: "02:28" },
            { ID: "XX0002", TITLE: "Example Program", CTYPE: "PRG", SCHED_TIME: " 6:00:00", SCHED_DUR: "28:30", RUN_DATE: "260102", RUN_TIME: " 6:00:01", RUN_DUR: "01:28:30" },
            { ID: "XX0003", TITLE: "Deleted Spot", CTYPE: "PRO", RUN_DATE: "260102", RUN_TIME: "07:00:00", deleted: true },
            { ID: "XX0004", TITLE: "No Times", CTYPE: "PRO", RUN_DATE: "260102" },
            { ID: "XX0005", TITLE: "Scheduled Only", CTYPE: "IDS", SCHED_TIME: "08:00:00" },
          ],
          { withHeader },
        ),
      );
    });

    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    it("reads every field of a record", () => {
      const { entries } = parser.parseFile(file, "2026-01-02");
      expect(entries[0]).toEqual({
        cartId: "XX0001",
        title: "Example Song",
        artist: "Example Artist",
        category: "MUS",
        airDate: "2026-01-01",
        scheduledTime: "23:57:00",
        actualTime: "23:57:57",
        scheduledDuration: 148,
        actualDuration: 148,
        sourceFile: "260102.OUT",
      });
    });

    it("pads single-digit hours and reads hour-long durations", () => {
      const { entries } = parser.parseFile(file, "2026-01-02");
      expect(entries[1].actualTime).toBe("06:00:01");
      expect(entries[1].scheduledDuration).toBe(1710);
      expect(entries[1].actualDuration).toBe(5310);
    });

    it("leaves out deleted records and reports records without a time", () => {
      const { entries, warnings } = parser.parseFile(file, "2026-01-02");
      expect(entries.map((e) => e.cartId)).toEqual(["XX0001", "XX0002", "XX0005"]);
      expect(warnings).toEqual([expect.stringContaining("Skipped 1 record")]);
    });

    it("uses the file's date when a record has no run date", () => {
      const { entries } = parser.parseFile(file, "2026-01-02");
      expect(entries[2].airDate).toBe("2026-01-02");
    });
  });

  describe("parseFile edge cases", () => {
    it("rejects files smaller than minimum header size", () => {
      const tinyFile = path.join(os.tmpdir(), "__test_tiny.OUT");
      fs.writeFileSync(tinyFile, Buffer.alloc(100));
      try {
        const result = parser.parseFile(tinyFile, "2026-01-02");
        expect(result.entries).toHaveLength(0);
        expect(result.warnings.length).toBeGreaterThan(0);
        expect(result.warnings[0]).toContain("too small");
      } finally {
        fs.unlinkSync(tinyFile);
      }
    });

    it("returns warning for non-existent file", () => {
      const result = parser.parseFile("/does/not/exist.OUT", "2026-01-02");
      expect(result.entries).toHaveLength(0);
      expect(result.warnings.length).toBeGreaterThan(0);
      expect(result.warnings[0]).toContain("Cannot read file");
    });
  });
});
