/**
 * Logger - Renderer process logging utility
 *
 * Forwards logs to main process via IPC for centralized logging.
 * In development, also logs to console for convenience.
 */

// Simple logger interface for renderer
interface Logger {
    info: (message: string, ...args: unknown[]) => void;
    warn: (message: string, ...args: unknown[]) => void;
    error: (message: string, ...args: unknown[]) => void;
    debug: (message: string, ...args: unknown[]) => void;
}

const isDevelopment = process.env.NODE_ENV !== "production";

// Helper to send log to main process via IPC
const sendToMain = (level: string, message: string, ...args: unknown[]): void => {
    // In future, we can add IPC handler to forward to main process
    // For now, just console log
    const formattedMessage = `[Renderer:${level.toUpperCase()}] ${message}`;

    if (isDevelopment) {
        switch (level) {
            case "error":
                console.error(formattedMessage, ...args);
                break;
            case "warn":
                console.warn(formattedMessage, ...args);
                break;
            case "debug":
                console.debug(formattedMessage, ...args);
                break;
            default:
                console.log(formattedMessage, ...args);
        }
    }
};

export const logger: Logger = {
    info: (message, ...args) => sendToMain("info", message, ...args),
    warn: (message, ...args) => sendToMain("warn", message, ...args),
    error: (message, ...args) => sendToMain("error", message, ...args),
    debug: (message, ...args) => sendToMain("debug", message, ...args),
};

// Convenience exports
export const logInfo = logger.info;
export const logWarn = logger.warn;
export const logError = logger.error;
export const logDebug = logger.debug;
