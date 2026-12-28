/**
 * IPC Handlers for Pattern Detection
 */
import { logger } from "../utils/logger";
import { ipcMain } from "electron";
import type { IpcMainInvokeEvent } from "electron";
import { detectPattern, testPattern, type DetectionResult } from "../services/intelligentPatternDetector";

/**
 * Detect pattern from multiple sample filenames using intelligent analyzer
 */
ipcMain.handle(
    "pattern:detectIntelligent",
    async (_event: IpcMainInvokeEvent, sampleFiles: string[]) => {
        try {
            const result = detectPattern(sampleFiles);
            return { success: true, data: result };
        } catch (err) {
            logger.error("[Pattern] Detection error:", err);
            return {
                success: false,
                error: err instanceof Error ? err.message : "Failed to detect pattern",
            };
        }
    }
);

/**
 * Test a pattern against a filename and extract values (intelligent version)
 */
ipcMain.handle(
    "pattern:testIntelligent",
    async (
        _event: IpcMainInvokeEvent,
        pattern: string,
        filename: string
    ) => {
        try {
            const result = testPattern(pattern, filename);
            return { success: true, data: result };
        } catch (err) {
            logger.error("[Pattern] Test error:", err);
            return {
                success: false,
                error: err instanceof Error ? err.message : "Failed to test pattern",
            };
        }
    }
);

/**
 * Validate a regex pattern (intelligent version with better error messages)
 */
ipcMain.handle(
    "pattern:validateIntelligent",
    async (_event: IpcMainInvokeEvent, pattern: string) => {
        try {
            new RegExp(pattern);
            return { success: true, data: { valid: true } };
        } catch (err) {
            return {
                success: true,
                data: {
                    valid: false,
                    error: err instanceof Error ? err.message : "Invalid regex pattern",
                },
            };
        }
    }
);

export function registerPatternHandlers(): void {
    logger.info("[IPC] Pattern handlers registered");
}
