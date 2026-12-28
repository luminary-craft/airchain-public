/**
 * Proof of Airing Report Generator.
 *
 * Generates a PDF report showing when a show actually aired, with scheduled
 * vs actual times and durations. Used as proof for syndication contracts.
 *
 * PDF layout: header (profile/station info) -> table (date, times, durations) -> summary.
 * Reuses the pdfkit approach from InvoiceService.
 */
import fs from "node:fs";
import path from "node:path";
import type {
  ReportGenerator,
  ReportParams,
  ReportResult,
  ReportSummary,
} from "../../../shared/reportTypes";

export class ProofOfAiringGenerator implements ReportGenerator {
  readonly reportType = "proof-of-airing";
  readonly outputFormat = "pdf";

  private outputDir: string;

  /**
   * @param outputDir - Where to save generated PDFs. If omitted, uses
   *   Electron's documents path. Pass a custom path in tests.
   */
  constructor(outputDir?: string) {
    if (outputDir) {
      this.outputDir = outputDir;
    } else {
      // WHY lazy: `app` from electron is unavailable during Vitest; only
      // resolve the default path when actually running inside Electron.
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- see WHY above
      const { app } = require("electron");
      this.outputDir = path.join(app.getPath("documents"), "Bridge Reports");
    }
    if (!fs.existsSync(this.outputDir)) {
      fs.mkdirSync(this.outputDir, { recursive: true });
    }
  }

  async generate(params: ReportParams): Promise<ReportResult> {
    const { entries, profile, dateRange } = params;

    // Calculate summary
    const summary: ReportSummary = {
      totalEntries: entries.length,
      totalDurationSeconds: entries.reduce(
        (sum, e) => sum + e.actualDuration,
        0
      ),
      dateRange,
    };

    // Generate filename from profile slug + date range
    const profileSlug = profile
      ? profile.name.replace(/[^a-zA-Z0-9]/g, "_")
      : "station-wide";
    const filename = `proof_of_airing_${profileSlug}_${dateRange.start}_to_${dateRange.end}.pdf`;
    const filePath = path.join(this.outputDir, filename);

    // Generate the PDF (or text fallback)
    await this.createPdf(filePath, params, summary);

    return { filePath, summary };
  }

  /**
   * Creates the PDF document. Falls back to a plain-text report if
   * pdfkit is unavailable (shouldn't happen in production, but keeps
   * the generator resilient).
   */
  private async createPdf(
    outputPath: string,
    params: ReportParams,
    summary: ReportSummary
  ): Promise<void> {
    let PDFDocument: typeof import("pdfkit");
    try {
      PDFDocument = (await import("pdfkit")).default;
    } catch {
      await this.createTextReport(
        outputPath.replace(".pdf", ".txt"),
        params,
        summary
      );
      return;
    }

    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ margin: 50 });
      const writeStream = fs.createWriteStream(outputPath);
      writeStream.on("finish", resolve);
      writeStream.on("error", reject);
      doc.pipe(writeStream);

      const { entries, profile, dateRange } = params;

      // Header
      doc
        .fontSize(20)
        .fillColor("#333333")
        .text("Proof of Airing Report", { align: "center" });
      doc.moveDown(0.5);

      if (profile) {
        doc
          .fontSize(14)
          .fillColor("#00d9ff")
          .text(profile.showName || profile.name, { align: "center" });
      }

      doc
        .fontSize(10)
        .fillColor("#666666")
        .text(`Period: ${dateRange.start} to ${dateRange.end}`, {
          align: "center",
        })
        .text(`Generated: ${new Date().toLocaleDateString()}`, {
          align: "center",
        });

      doc.moveDown(2);

      // Table header — landscape-style layout with title/cart + times
      const tableTop = doc.y;
      const cols = {
        date: 50,
        title: 110,
        cartId: 260,
        actTime: 310,
        schedDur: 390,
        actDur: 460,
      };

      doc
        .fontSize(9)
        .fillColor("#333333")
        .text("Date", cols.date, tableTop)
        .text("Title", cols.title, tableTop)
        .text("Cart ID", cols.cartId, tableTop)
        .text("Air Time", cols.actTime, tableTop)
        .text("Sched. Dur.", cols.schedDur, tableTop)
        .text("Actual Dur.", cols.actDur, tableTop);

      doc
        .moveTo(50, tableTop + 14)
        .lineTo(550, tableTop + 14)
        .stroke("#cccccc");

      // Data rows with pagination
      let y = tableTop + 22;
      for (const entry of entries) {
        if (y > 700) {
          doc.addPage();
          y = 50;
        }

        // Truncate long titles to fit the column
        const truncTitle =
          entry.title.length > 22
            ? entry.title.slice(0, 20) + "…"
            : entry.title;

        doc
          .fontSize(8)
          .fillColor("#666666")
          .text(entry.airDate, cols.date, y)
          .text(truncTitle, cols.title, y)
          .text(entry.cartId, cols.cartId, y)
          .text(entry.actualTime, cols.actTime, y)
          .text(this.formatDuration(entry.scheduledDuration), cols.schedDur, y)
          .text(this.formatDuration(entry.actualDuration), cols.actDur, y);

        y += 16;
      }

      // Summary section
      doc.moveDown(3);
      doc.moveTo(300, doc.y).lineTo(550, doc.y).stroke("#cccccc");
      doc.moveDown(0.5);

      doc
        .fontSize(11)
        .fillColor("#333333")
        .text(`Total Airings: ${summary.totalEntries}`, 300)
        .text(
          `Total Air Time: ${this.formatDuration(summary.totalDurationSeconds)}`,
          300
        );

      doc.end();
    });
  }

  /** Plain-text fallback when pdfkit is unavailable. */
  private async createTextReport(
    outputPath: string,
    params: ReportParams,
    summary: ReportSummary
  ): Promise<void> {
    const lines: string[] = [
      "=".repeat(70),
      "PROOF OF AIRING REPORT",
      "=".repeat(70),
      "",
      `Show: ${params.profile?.showName || params.profile?.name || "Station-wide"}`,
      `Period: ${params.dateRange.start} to ${params.dateRange.end}`,
      `Generated: ${new Date().toLocaleDateString()}`,
      "",
      "-".repeat(90),
      "Date       | Title                  | Cart ID | Air Time | Sched Dur | Actual Dur",
      "-".repeat(90),
    ];

    for (const e of params.entries) {
      lines.push(
        `${e.airDate} | ${e.title.slice(0, 22).padEnd(22)} | ${e.cartId.padEnd(7)} | ${e.actualTime.padEnd(8)} | ${this.formatDuration(e.scheduledDuration).padEnd(9)} | ${this.formatDuration(e.actualDuration)}`
      );
    }

    lines.push(
      "",
      "-".repeat(70),
      `Total Airings: ${summary.totalEntries}`,
      `Total Air Time: ${this.formatDuration(summary.totalDurationSeconds)}`,
      "-".repeat(70)
    );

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
