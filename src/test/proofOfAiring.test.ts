/**
 * Tests for the Proof of Airing report generator.
 *
 * Uses a temp directory for output to avoid requiring Electron's `app` module.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import type { AirLogEntry, ReportParams } from "../shared/reportTypes";
import { ProofOfAiringGenerator } from "../main/services/reports/proofOfAiringGenerator";

/** Factory for test AirLogEntry objects. */
function makeEntry(overrides: Partial<AirLogEntry> = {}): AirLogEntry {
  return {
    cartId: "XX0150",
    title: "Test Show",
    artist: "Test Artist",
    category: "PRG",
    airDate: "2026-01-02",
    scheduledTime: "19:00:00",
    actualTime: "19:00:47",
    scheduledDuration: 1800,
    actualDuration: 1795,
    sourceFile: "260102.OUT",
    ...overrides,
  };
}

describe("ProofOfAiringGenerator", () => {
  let tmpDir: string;
  let generator: ProofOfAiringGenerator;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poa-test-"));
    generator = new ProofOfAiringGenerator(tmpDir);
  });

  afterAll(() => {
    // Clean up temp directory
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("reports correct type and format metadata", () => {
    expect(generator.reportType).toBe("proof-of-airing");
    expect(generator.outputFormat).toBe("pdf");
  });

  it("generates a summary with correct totals", async () => {
    const entries = [
      makeEntry({ airDate: "2026-01-02", actualDuration: 1800 }),
      makeEntry({ airDate: "2026-01-03", actualDuration: 1200 }),
      makeEntry({ airDate: "2026-01-04", actualDuration: 900 }),
    ];

    const params: ReportParams = {
      entries,
      dateRange: { start: "2026-01-01", end: "2026-01-31" },
    };

    const result = await generator.generate(params);
    expect(result.summary.totalEntries).toBe(3);
    expect(result.summary.totalDurationSeconds).toBe(3900);
    expect(result.summary.dateRange.start).toBe("2026-01-01");
    expect(result.summary.dateRange.end).toBe("2026-01-31");
    // File should have been created (text fallback since pdfkit may not work in test)
    expect(result.filePath).toBeTruthy();
  });

  it("handles empty entries list", async () => {
    const result = await generator.generate({
      entries: [],
      dateRange: { start: "2026-01-01", end: "2026-01-31" },
    });

    expect(result.summary.totalEntries).toBe(0);
    expect(result.summary.totalDurationSeconds).toBe(0);
  });

  it("includes profile name in filename when provided", async () => {
    const result = await generator.generate({
      entries: [makeEntry()],
      profile: { name: "Test Show", id: 1 } as any,
      dateRange: { start: "2026-01-01", end: "2026-01-31" },
    });

    expect(result.filePath).toContain("Test_Show");
  });

  it("uses 'station-wide' in filename when no profile", async () => {
    const result = await generator.generate({
      entries: [makeEntry()],
      dateRange: { start: "2026-01-01", end: "2026-01-31" },
    });

    expect(result.filePath).toContain("station-wide");
  });
});
