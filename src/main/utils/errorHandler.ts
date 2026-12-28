/**
 * Main Process Error Handler
 * 
 * This catches errors in the main process (Node.js side) that would otherwise
 * crash the entire Electron app silently.
 * 
 * Think of this as a "last resort" safety net - it catches errors that slip
 * through everything else and logs them properly.
 * 
 * Examples of errors this catches:
 * - Unhandled Promise rejections
 * - Uncaught exceptions
 * - Crashes in background tasks
 */

import { app, dialog } from "electron";
import { logger } from "./logger";
import { ErrorReportGate } from "./errorReportGate";
import { getEmailService } from "../services/emailService";

/**
 * Gate deciding dialog vs. email per error (see errorReportGate.ts for the
 * policy). Lazily created because app.isPackaged needs the app module ready.
 */
let reportGate: ErrorReportGate | null = null;
const getReportGate = (): ErrorReportGate => {
    if (!reportGate) {
        reportGate = new ErrorReportGate({ isPackaged: app.isPackaged });
    }
    return reportGate;
};

/**
 * Shows a native error dialog to the user.
 * This is better than a silent crash!
 */
const showErrorDialog = (error: Error, context: string): void => {
    const message = `An unexpected error occurred in ${context}.\n\nError: ${error.message}\n\nThe application will continue running, but some features may not work correctly.`;

    dialog.showErrorBox("Application Error", message);
};

/**
 * Routes an uncaught error to the right channel(s).
 *
 * WHY: dev runs are attended, so a modal dialog is helpful. Packaged runs are
 * unattended (production server) — dialogs would pile up unclicked, so we log
 * and send a rate-limited email instead (if email notifications are configured).
 * Logging is done by the callers unconditionally before this runs.
 */
const reportError = (error: Error, context: string): void => {
    try {
        const decision = getReportGate().decide(error.message);

        if (decision.showDialog) {
            showErrorDialog(error, context);
        }

        if (decision.sendEmail) {
            // Fire-and-forget: the error handler must never await or throw.
            void getEmailService().sendAppErrorAlert(context, error.message);
        }
    } catch (reportingError) {
        // WHY: A failure while reporting an error must never crash the handler.
        logger.error("[ErrorHandler] Failed to report error:", reportingError);
    }
};

/**
 * Handles uncaught exceptions (errors that weren't caught with try/catch).
 */
const handleUncaughtException = (error: Error): void => {
    logger.error("❌ Uncaught Exception:", error);
    logger.error("Stack trace:", error.stack);

    reportError(error, "the main process");

    // Don't exit the app - try to keep running
    // (Electron default behavior is to crash the app)
};

/**
 * Handles unhandled Promise rejections (async errors that weren't caught).
 */
const handleUnhandledRejection = (reason: unknown, promise: Promise<unknown>): void => {
    const error = reason instanceof Error ? reason : new Error(String(reason));

    logger.error("❌ Unhandled Promise Rejection:", error);
    logger.error("Promise:", promise);

    reportError(error, "a background task");
};

/**
 * Registers all error handlers.
 * Call this early in your app startup.
 */
export const registerErrorHandlers = (): void => {
    logger.info("[ErrorHandler] Registering global error handlers");

    // Catch uncaught exceptions
    process.on("uncaughtException", handleUncaughtException);

    // Catch unhandled promise rejections
    process.on("unhandledRejection", handleUnhandledRejection);

    // Log when app is about to quit (helps with debugging crashes)
    app.on("will-quit", () => {
        logger.info("[App] Application shutting down gracefully");
    });

    logger.info("[ErrorHandler] Error handlers registered successfully");
};

/**
 * Wraps a function with try/catch and logs errors.
 * Useful for event handlers and callbacks.
 */
export const withErrorHandling =
    <T extends (...args: any[]) => any>(fn: T, context: string): T =>
        ((...args: any[]) => {
            try {
                const result = fn(...args);

                // Handle async functions
                if (result instanceof Promise) {
                    return result.catch((error) => {
                        logger.error(`Error in ${context}:`, error);
                        throw error;
                    });
                }

                return result;
            } catch (error) {
                logger.error(`Error in ${context}:`, error);
                throw error;
            }
        }) as T;
