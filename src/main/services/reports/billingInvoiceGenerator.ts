/**
 * Billing Invoice Generator.
 *
 * Generates PDF invoices based on air log entries with configurable billing models:
 *   - per-airing: count(entries) x rate
 *   - per-minute: sum(actualDuration) / 60 x rate
 *   - monthly-flat: fixed rate (entries included for proof only)
 *   - revenue-share: manual amount entry (entered in UI each period)
 *
 * PDF layout extends proof-of-airing with an invoice header + billing section.
 * Reuses pdfkit layout patterns from the original InvoiceService.
 */
import fs from "node:fs";
import path from "node:path";
import type {
  ReportGenerator,
  ReportParams,
  ReportResult,
  ReportSummary,
  BillingConfig,
  AirLogEntry,
} from "../../../shared/reportTypes";
import { getLastInvoiceCounter } from "../../database/repositories/invoiceRepo";

export class BillingInvoiceGenerator implements ReportGenerator {
  readonly reportType = "billing";
  readonly outputFormat = "pdf";

  private outputDir: string;
  private invoiceCounter: number;

  /**
   * @param outputDir - Where to save generated PDFs. If omitted, uses
   *   Electron's documents path. Pass a custom path in tests.
   * @param initialCounter - Starting invoice counter. If omitted, reads from
   *   the DB via invoiceRepo. Pass a number in tests to avoid DB dependency.
   */
  constructor(outputDir?: string, initialCounter?: number) {
    if (outputDir) {
      this.outputDir = outputDir;
    } else {
      // WHY lazy: `app` from electron is unavailable during Vitest
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- see WHY above
      const { app } = require("electron");
      this.outputDir = path.join(app.getPath("documents"), "Bridge Reports");
    }
    if (!fs.existsSync(this.outputDir)) {
      fs.mkdirSync(this.outputDir, { recursive: true });
    }

    if (initialCounter !== undefined) {
      this.invoiceCounter = initialCounter;
    } else {
      // Resume counter from DB to avoid duplicate invoice numbers
      this.invoiceCounter = getLastInvoiceCounter();
    }
  }

  async generate(params: ReportParams): Promise<ReportResult> {
    const { entries, profile, dateRange, billing } = params;

    // Calculate billing amount based on model
    const amount = this.calculateAmount(entries, billing);

    const summary: ReportSummary = {
      totalEntries: entries.length,
      totalDurationSeconds: entries.reduce(
        (sum, e) => sum + e.actualDuration,
        0
      ),
      dateRange,
      amount,
    };

    // Generate invoice number (same format as legacy: PREFIX-YYYYMM-NNNN)
    const invoiceNumber = this.generateInvoiceNumber(profile?.name || "GEN");

    const profileSlug = profile
      ? profile.name.replace(/[^a-zA-Z0-9]/g, "_")
      : "station-wide";
    const filename = `invoice_${invoiceNumber}_${profileSlug}.pdf`;
    const filePath = path.join(this.outputDir, filename);

    // Generate the PDF (or text fallback)
    await this.createPdf(filePath, params, summary, invoiceNumber);

    return { filePath, summary };
  }

  /**
   * Calculates billing amount based on the billing model.
   *
   * WHY switch: Each model has fundamentally different math. Switch keeps it
   * readable and makes it easy to add new models later.
   */
  private calculateAmount(
    entries: AirLogEntry[],
    billing?: BillingConfig
  ): number {
    if (!billing) return 0;

    switch (billing.model) {
      case "per-airing":
        return entries.length * (billing.rate || 0);

      case "per-minute": {
        const totalMinutes =
          entries.reduce((sum, e) => sum + e.actualDuration, 0) / 60;
        return totalMinutes * (billing.rate || 0);
      }

      case "monthly-flat":
        return billing.rate || 0;

      case "revenue-share":
        // WHY: Revenue share amounts vary per period and are entered manually
        // in the report generation UI, not calculated from entries.
        return billing.revenueShareAmount || 0;

      default:
        return 0;
    }
  }

  /**
   * Generates an invoice number in the format PREFIX-YYYYMM-NNNN.
   * Increments the internal counter each time.
   */
  private generateInvoiceNumber(profileName: string): string {
    const prefix = profileName.substring(0, 3).toUpperCase();
    const date = new Date();
    const dateStr = `${date.getFullYear()}${(date.getMonth() + 1).toString().padStart(2, "0")}`;
    const seq = (++this.invoiceCounter).toString().padStart(4, "0");
    return `${prefix}-${dateStr}-${seq}`;
  }

  /**
   * Creates the PDF invoice. Falls back to plain text if pdfkit unavailable.
   */
  private async createPdf(
    outputPath: string,
    params: ReportParams,
    summary: ReportSummary,
    invoiceNumber: string
  ): Promise<void> {
    let PDFDocument: typeof import("pdfkit");
    try {
      PDFDocument = (await import("pdfkit")).default;
    } catch {
      await this.createTextInvoice(
        outputPath.replace(".pdf", ".txt"),
        params,
        summary,
        invoiceNumber
      );
      return;
    }

    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ margin: 50 });
      const writeStream = fs.createWriteStream(outputPath);
      writeStream.on("finish", resolve);
      writeStream.on("error", reject);
      doc.pipe(writeStream);

      const { entries, profile, dateRange, billing } = params;

      // Header — "Airchain" branding
      doc
        .fontSize(24)
        .fillColor("#00d9ff")
        .text("Airchain", { align: "left" });
      doc
        .fontSize(10)
        .fillColor("#666666")
        .text("Audio Processing Services", { align: "left" });
      doc.moveDown(2);

      // Invoice info (right-aligned)
      doc
        .fontSize(18)
        .fillColor("#333333")
        .text("INVOICE", { align: "right" });
      doc
        .fontSize(10)
        .fillColor("#666666")
        .text(`Invoice #: ${invoiceNumber}`, { align: "right" })
        .text(`Date: ${new Date().toLocaleDateString()}`, { align: "right" })
        .text(`Period: ${dateRange.start} - ${dateRange.end}`, {
          align: "right",
        });

      doc.moveDown(2);

      // Show info
      if (profile) {
        doc
          .fontSize(12)
          .fillColor("#333333")
          .text(`Show: ${profile.showName || profile.name}`, {
            underline: true,
          });
        doc.moveDown();
      }

      // Airing table
      const tableTop = doc.y;
      const cols = {
        date: 50,
        schedTime: 140,
        actTime: 230,
        schedDur: 320,
        actDur: 420,
      };

      doc
        .fontSize(9)
        .fillColor("#333333")
        .text("Date", cols.date, tableTop)
        .text("Sched. Time", cols.schedTime, tableTop)
        .text("Actual Time", cols.actTime, tableTop)
        .text("Sched. Dur.", cols.schedDur, tableTop)
        .text("Actual Dur.", cols.actDur, tableTop);

      doc
        .moveTo(50, tableTop + 14)
        .lineTo(550, tableTop + 14)
        .stroke("#cccccc");

      // Limit visible rows to keep the invoice focused (30 rows per page)
      let y = tableTop + 22;
      const maxRows = Math.min(entries.length, 30);
      for (let i = 0; i < maxRows; i++) {
        if (y > 650) {
          doc.addPage();
          y = 50;
        }
        const e = entries[i];
        doc
          .fontSize(8)
          .fillColor("#666666")
          .text(e.airDate, cols.date, y)
          .text(e.scheduledTime, cols.schedTime, y)
          .text(e.actualTime, cols.actTime, y)
          .text(this.formatDuration(e.scheduledDuration), cols.schedDur, y)
          .text(this.formatDuration(e.actualDuration), cols.actDur, y);
        y += 16;
      }

      if (entries.length > maxRows) {
        doc
          .fontSize(8)
          .fillColor("#999999")
          .text(`... and ${entries.length - maxRows} more airings`, 50, y);
      }

      // Billing summary section
      doc.moveDown(3);
      doc.moveTo(300, doc.y).lineTo(550, doc.y).stroke("#cccccc");
      doc.moveDown(0.5);

      doc
        .fontSize(10)
        .fillColor("#333333")
        .text(`Total Airings: ${summary.totalEntries}`, 300)
        .text(
          `Total Duration: ${this.formatDuration(summary.totalDurationSeconds)}`,
          300
        );

      if (billing) {
        doc.moveDown(0.5);
        doc
          .fontSize(10)
          .fillColor("#666666")
          .text(`Billing Model: ${billing.model}`, 300);
        if (billing.rate && billing.model !== "revenue-share") {
          doc.text(`Rate: $${billing.rate.toFixed(2)}`, 300);
        }
      }

      doc.moveDown(0.5);
      doc
        .fontSize(16)
        .fillColor("#00d9ff")
        .text(`Total: $${(summary.amount || 0).toFixed(2)}`, 300);

      doc.end();
    });
  }

  /** Plain-text fallback when pdfkit is unavailable. */
  private async createTextInvoice(
    outputPath: string,
    params: ReportParams,
    summary: ReportSummary,
    invoiceNumber: string
  ): Promise<void> {
    const lines: string[] = [
      "=".repeat(60),
      "Airchain - Audio Processing Services",
      "=".repeat(60),
      "",
      `INVOICE #: ${invoiceNumber}`,
      `Date: ${new Date().toLocaleDateString()}`,
      `Period: ${params.dateRange.start} - ${params.dateRange.end}`,
      `Show: ${params.profile?.showName || params.profile?.name || "Station-wide"}`,
      "",
      "-".repeat(60),
      `Total Airings: ${summary.totalEntries}`,
      `Total Duration: ${this.formatDuration(summary.totalDurationSeconds)}`,
      `Billing Model: ${params.billing?.model || "none"}`,
      `Total: $${(summary.amount || 0).toFixed(2)}`,
      "-".repeat(60),
    ];

    fs.writeFileSync(outputPath, lines.join("\n"));
  }

  /** Formats seconds as H:MM:SS or M:SS. */
  private formatDuration(seconds: number): string {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) {
      return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
    }
    return `${m}:${s.toString().padStart(2, "0")}`;
  }
}
