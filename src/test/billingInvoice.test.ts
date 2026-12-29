/**
 * Tests for the Billing Invoice report generator.
 *
 * Uses a temp directory and a fixed last number to avoid requiring Electron's
 * `app` module and DB access.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import type {
  AirLogEntry,
  ReportParams,
  BillingConfig,
} from "../shared/reportTypes";
import { BillingInvoiceGenerator } from "../main/services/reports/billingInvoiceGenerator";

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

describe("BillingInvoiceGenerator", () => {
  let tmpDir: string;
  let generator: BillingInvoiceGenerator;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "billing-test-"));
    // Pass tmpDir and a fixed last number to avoid Electron + DB deps
    generator = new BillingInvoiceGenerator(tmpDir, () => 1000);
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("reports correct type and format metadata", () => {
    expect(generator.reportType).toBe("billing");
    expect(generator.outputFormat).toBe("pdf");
  });

  it("calculates per-airing billing correctly", async () => {
    const billing: BillingConfig = { model: "per-airing", rate: 25 };
    const entries = [makeEntry(), makeEntry(), makeEntry()];

    const result = await generator.generate({
      entries,
      dateRange: { start: "2026-01-01", end: "2026-01-31" },
      billing,
    });

    // 3 entries * $25 = $75
    expect(result.summary.amount).toBe(75);
    expect(result.summary.totalEntries).toBe(3);
  });

  it("calculates per-minute billing correctly", async () => {
    const billing: BillingConfig = { model: "per-minute", rate: 2 };
    // 1800 seconds = 30 minutes
    const entries = [makeEntry({ actualDuration: 1800 })];

    const result = await generator.generate({
      entries,
      dateRange: { start: "2026-01-01", end: "2026-01-31" },
      billing,
    });

    // 30 minutes * $2 = $60
    expect(result.summary.amount).toBe(60);
  });

  it("uses flat rate for monthly-flat model", async () => {
    const billing: BillingConfig = { model: "monthly-flat", rate: 500 };
    const result = await generator.generate({
      entries: [makeEntry()],
      dateRange: { start: "2026-01-01", end: "2026-01-31" },
      billing,
    });

    expect(result.summary.amount).toBe(500);
  });

  it("uses manual amount for revenue-share model", async () => {
    const billing: BillingConfig = {
      model: "revenue-share",
      revenueSharePercent: 10,
      revenueShareAmount: 350,
    };
    const result = await generator.generate({
      entries: [makeEntry()],
      dateRange: { start: "2026-01-01", end: "2026-01-31" },
      billing,
    });

    // Revenue share uses the manual amount directly
    expect(result.summary.amount).toBe(350);
  });

  it("returns $0 when no billing config provided", async () => {
    const result = await generator.generate({
      entries: [makeEntry()],
      dateRange: { start: "2026-01-01", end: "2026-01-31" },
    });

    expect(result.summary.amount).toBe(0);
  });

  it("includes invoice number in filename", async () => {
    const billing: BillingConfig = { model: "per-airing", rate: 10 };
    const result = await generator.generate({
      entries: [makeEntry()],
      profile: { name: "Test Show", id: 1 } as any,
      dateRange: { start: "2026-01-01", end: "2026-01-31" },
      billing,
    });

    // Filename should contain the invoice number pattern
    expect(result.filePath).toMatch(/invoice_.*_Test_Show/);
  });
});
