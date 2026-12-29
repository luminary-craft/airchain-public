/**
 * Invoice numbers must never repeat, and a new invoice must never replace an
 * older PDF, including after Airchain restarts.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canUseBetterSqlite3, setupTestDb, teardownTestDb } from "./helpers/dbSetup";

let db: any;
vi.mock("../main/database/connection", () => ({ getConnection: () => db }));

import { BillingInvoiceGenerator } from "../main/services/reports/billingInvoiceGenerator";
import { getAllReports, saveReport } from "../main/database/repositories/reportRepo";

const describeDb = canUseBetterSqlite3 ? describe : describe.skip;
const RANGE = { start: "2026-12-01", end: "2026-12-31" };

describeDb("invoice numbers", () => {
  let dir: string;

  beforeEach(async () => {
    db = await setupTestDb();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "invoice-numbers-"));
  });
  afterEach(async () => {
    await teardownTestDb(db);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** What starting Airchain does: a new generator. */
  const start = () => new BillingInvoiceGenerator(dir);

  /** What "Generate Report" does: make the PDF, then add it to the report history. */
  const invoice = async (generator: BillingInvoiceGenerator, name: string | null = "Test Show") => {
    const { filePath, summary } = await generator.generate({
      entries: [],
      profile: name === null ? undefined : ({ id: 1, name } as any),
      dateRange: RANGE,
      billing: { model: "monthly-flat", rate: 10 },
    });
    saveReport("billing", null, name, RANGE.start, RANGE.end, filePath, summary, false);
    return filePath;
  };
  const numberOf = (filePath: string) => Number(/-(\d+)_[^-]*(?:-wide)?\.pdf$/.exec(filePath)?.[1]);

  it("starts at 1001 and counts up", async () => {
    const generator = start();
    expect(numberOf(await invoice(generator))).toBe(1001);
    expect(numberOf(await invoice(generator))).toBe(1002);
  });

  it("continues after a restart and keeps the earlier PDF", async () => {
    const first = await invoice(start());
    const original = fs.readFileSync(first);
    const second = await invoice(start());

    expect(numberOf(second)).toBe(1002);
    expect(fs.readFileSync(first).equals(original)).toBe(true);
  });

  it("continues after a restart when the earlier PDF was moved away", async () => {
    fs.rmSync(await invoice(start()));
    expect(numberOf(await invoice(start()))).toBe(1002);
  });

  it("continues from the PDFs in the folder when the history is empty", async () => {
    fs.writeFileSync(path.join(dir, "invoice_ABC-202611-1041_Another_Show.pdf"), "earlier invoice");
    expect(numberOf(await invoice(start()))).toBe(1042);
  });

  it("continues past 9999", async () => {
    fs.writeFileSync(path.join(dir, "invoice_ABC-202611-9999_Another_Show.pdf"), "earlier invoice");
    expect(numberOf(await invoice(start()))).toBe(10000);
    expect(numberOf(await invoice(start()))).toBe(10001);
  });

  it("counts invoices recorded by early versions", async () => {
    db.prepare("INSERT INTO profiles (id, name, config_json) VALUES (1, 'Old Show', '{}')").run();
    db.prepare(
      "INSERT INTO invoices (invoice_number, profile_id, start_date, end_date) VALUES ('OLD-202601-1500', 1, '2026-01-01', '2026-01-31')"
    ).run();
    expect(numberOf(await invoice(start()))).toBe(1501);
  });

  it("ignores numbers in other reports, files and folders", async () => {
    fs.writeFileSync(path.join(dir, "proof_of_airing_Show_2026-12-01_to_2026-12-31.pdf"), "report");
    fs.writeFileSync(path.join(dir, "notes-202612-7777_x.pdf"), "not an invoice");
    saveReport(
      "proof-of-airing",
      null,
      null,
      RANGE.start,
      RANGE.end,
      "C:\\x\\invoice_ABC-202612-8888_x.pdf",
      null,
      false
    );
    saveReport("billing", null, null, RANGE.start, RANGE.end, null, null, false);
    expect(numberOf(await invoice(start()))).toBe(1001);
  });

  it("gives two invoices made at the same moment different numbers", async () => {
    const generator = start();
    const files = await Promise.all([invoice(generator), invoice(generator)]);
    expect(files.map(numberOf).sort()).toEqual([1001, 1002]);
  });

  it.each(["A/B Show", "5:00 News", "a?b", "..\\..\\x", "!!!"])(
    "makes a valid file for a show called %s",
    async (name) => {
      const filePath = await invoice(start(), name);
      expect(path.dirname(filePath)).toBe(dir);
      expect(fs.readdirSync(dir)).toEqual([path.basename(filePath)]);
      expect(fs.statSync(filePath).size).toBeGreaterThan(0);
      expect(numberOf(await invoice(start(), name))).toBe(1002);
    }
  );

  it("numbers station-wide invoices too", async () => {
    expect(path.basename(await invoice(start(), null))).toMatch(
      /^invoice_GEN-\d{6}-1001_station-wide\.pdf$/
    );
    expect(numberOf(await invoice(start(), null))).toBe(1002);
    expect(getAllReports()).toHaveLength(2);
  });
});
