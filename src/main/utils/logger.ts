/**
 * Logger - Main process logging utility
 *
 * Features:
 * - File logging to app data directory
 * - Console logging in development
 * - Configurable log levels
 * - Automatic log rotation
 */
import log from "electron-log";
import { app } from "electron";
import path from "path";
import { captureConsole } from "./captureConsole";

// Configure log file path
log.transports.file.resolvePathFn = () =>
    path.join(app.getPath("userData"), "logs", "main.log");

// Set log levels
log.transports.file.level = "info";
log.transports.console.level = process.env.NODE_ENV === "production" ? "warn" : "debug";

// Format logs
log.transports.file.format = "[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}] {text}";
log.transports.console.format = "[{h}:{i}:{s}.{ms}] [{level}] {text}";

// Max log file size (10MB)
log.transports.file.maxSize = 10 * 1024 * 1024;

// Redirect bare console.* into electron-log so the whole main process lands in
// main.log — not just the code that remembered to import this module.
//
// WHY at module scope: this runs the moment anything imports the logger, which
// main/index.ts does via registerErrorHandlers() before the engine starts, so
// every runtime log (polling, watching, processing) is captured. Must come
// AFTER the transport config above so the first captured line is already
// formatted and level-filtered correctly.
//
// WHY this matters operationally: ftp-poller, watcher and profile-engine log
// exclusively with console.* (~145 calls between them). Before this, an
// unattended machine that stopped ingesting left nothing in the log to explain
// why — including secretStore's "credential must be re-entered" error, the
// single most likely failure after moving to a new machine.
captureConsole(console as unknown as Record<string, unknown>, log.functions);

// Export configured logger
export const logger = log;

// Convenience methods
export const logInfo = (message: string, ...args: unknown[]): void => {
    logger.info(message, ...args);
};

export const logWarn = (message: string, ...args: unknown[]): void => {
    logger.warn(message, ...args);
};

export const logError = (message: string, ...args: unknown[]): void => {
    logger.error(message, ...args);
};

export const logDebug = (message: string, ...args: unknown[]): void => {
    logger.debug(message, ...args);
};
