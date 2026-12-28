/**
 * Report IPC Handlers - Log import, report generation, and history.
 *
 * Follows the same pattern as invoiceHandlers.ts and jobHandlers.ts:
 * - Domain:action channel naming
 * - { success, data, error } response envelope
 * - Try/catch with console.error for debugging
 */
import { logger } from "../utils/logger";
import { ipcMain } from "electron";
import { LogIndexService } from "../services/logIndexService";
import { ProofOfAiringGenerator } from "../services/reports/proofOfAiringGenerator";
import { BillingInvoiceGenerator } from "../services/reports/billingInvoiceGenerator";
import { getProfileById } from "../database/repositories/profileRepo";
import {
  saveReport,
  getAllReports,
} from "../database/repositories/reportRepo";
import type { BillingConfig, ReportSummary } from "../../shared/reportTypes";

/**
 * Registers all report-related IPC handlers.
 *
 * WHY instantiation is inside this function: ProofOfAiringGenerator and
 * BillingInvoiceGenerator call `app.getPath("documents")` in their
 * constructors. That API is only available after Electron's app "ready"
 * event. This module is imported at the top of main/index.ts (module-load
 * time), but registerReportHandlers() is called inside app.whenReady(),
 * so instantiating here guarantees the app is ready.
 */
export const registerReportHandlers = (): void => {
  const logIndex = new LogIndexService();
  const proofGenerator = new ProofOfAiringGenerator();
  const billingGenerator = new BillingInvoiceGenerator();
  // Import logs from a directory using the specified parser
  ipcMain.handle(
    "reports:importLogs",
    async (_event, logDir: string, parserType: string) => {
      try {
        const result = logIndex.importLogs(logDir, parserType);
        return { success: true, data: result };
      } catch (error) {
        logger.error("[Reports] Log import failed:", error);
        return { success: false, error: String(error) };
      }
    }
  );

  // Get current log import status (days indexed, date range, etc.)
  ipcMain.handle("reports:getImportStatus", async () => {
    try {
      const status = logIndex.getImportStatus();
      return { success: true, data: status };
    } catch (error) {
      logger.error("[Reports] Failed to get import status:", error);
      return { success: false, error: String(error) };
    }
  });

  // Query air log entries by profile and date range
  ipcMain.handle(
    "reports:queryByProfile",
    async (
      _event,
      profileId: number,
      startDate: string,
      endDate: string
    ) => {
      try {
        const entries = logIndex.queryByProfile(profileId, startDate, endDate);
        return { success: true, data: entries };
      } catch (error) {
        logger.error("[Reports] Query by profile failed:", error);
        return { success: false, error: String(error) };
      }
    }
  );

  // Generate a preview (summary stats only, no file created on disk)
  ipcMain.handle(
    "reports:generatePreview",
    async (
      _event,
      reportType: string,
      profileId: number | null,
      startDate: string,
      endDate: string,
      billing?: BillingConfig
    ) => {
      try {
        // Get entries via profile or category query
        let entries;
        if (profileId) {
          entries = logIndex.queryByProfile(profileId, startDate, endDate);
        } else {
          entries = logIndex.queryByCategory("PRG", startDate, endDate);
        }

        const totalDuration = entries.reduce(
          (sum, e) => sum + e.actualDuration,
          0
        );

        // Calculate billing amount for preview
        let amount = 0;
        if (billing) {
          switch (billing.model) {
            case "per-airing":
              amount = entries.length * (billing.rate || 0);
              break;
            case "per-minute":
              amount = (totalDuration / 60) * (billing.rate || 0);
              break;
            case "monthly-flat":
              amount = billing.rate || 0;
              break;
            case "revenue-share":
              amount = billing.revenueShareAmount || 0;
              break;
          }
        }

        const summary: ReportSummary = {
          totalEntries: entries.length,
          totalDurationSeconds: totalDuration,
          dateRange: { start: startDate, end: endDate },
          amount: reportType === "billing" ? amount : undefined,
        };

        return { success: true, data: summary };
      } catch (error) {
        logger.error("[Reports] Preview generation failed:", error);
        return { success: false, error: String(error) };
      }
    }
  );

  // Generate a full report (creates a PDF/text file on disk)
  ipcMain.handle(
    "reports:generate",
    async (
      _event,
      reportType: string,
      profileId: number | null,
      startDate: string,
      endDate: string,
      billing?: BillingConfig
    ) => {
      try {
        // Get entries
        let entries;
        if (profileId) {
          entries = logIndex.queryByProfile(profileId, startDate, endDate);
        } else {
          entries = logIndex.queryByCategory("PRG", startDate, endDate);
        }

        // Get profile for report header
        const profile = profileId
          ? getProfileById(profileId) ?? undefined
          : undefined;

        const params = {
          entries,
          profile,
          dateRange: { start: startDate, end: endDate },
          billing,
        };

        // Generate via appropriate generator
        let result;
        if (reportType === "billing") {
          result = await billingGenerator.generate(params);
        } else {
          result = await proofGenerator.generate(params);
        }

        // Save report record to DB for history
        saveReport(
          reportType,
          profileId,
          profile?.name ?? null,
          startDate,
          endDate,
          result.filePath,
          result.summary,
          false // manual generation
        );

        return { success: true, data: result };
      } catch (error) {
        logger.error("[Reports] Report generation failed:", error);
        return { success: false, error: String(error) };
      }
    }
  );

  // Get report generation history (includes legacy invoices)
  ipcMain.handle("reports:getHistory", async () => {
    try {
      const reports = getAllReports();
      return { success: true, data: reports };
    } catch (error) {
      logger.error("[Reports] Failed to get report history:", error);
      return { success: false, error: String(error) };
    }
  });
};
