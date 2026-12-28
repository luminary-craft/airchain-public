/**
 * Logger Utility Tests (Renderer)
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { logger, logInfo, logWarn, logError, logDebug } from "../renderer/utils/logger";

describe("Renderer Logger", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe("logger object", () => {
        it("should have info method", () => {
            expect(logger.info).toBeDefined();
            expect(typeof logger.info).toBe("function");
        });

        it("should have warn method", () => {
            expect(logger.warn).toBeDefined();
            expect(typeof logger.warn).toBe("function");
        });

        it("should have error method", () => {
            expect(logger.error).toBeDefined();
            expect(typeof logger.error).toBe("function");
        });

        it("should have debug method", () => {
            expect(logger.debug).toBeDefined();
            expect(typeof logger.debug).toBe("function");
        });
    });

    describe("convenience functions", () => {
        it("should expose logInfo", () => {
            expect(logInfo).toBeDefined();
            expect(typeof logInfo).toBe("function");
        });

        it("should expose logWarn", () => {
            expect(logWarn).toBeDefined();
            expect(typeof logWarn).toBe("function");
        });

        it("should expose logError", () => {
            expect(logError).toBeDefined();
            expect(typeof logError).toBe("function");
        });

        it("should expose logDebug", () => {
            expect(logDebug).toBeDefined();
            expect(typeof logDebug).toBe("function");
        });
    });

    describe("logging calls", () => {
        it("should call info with message and args", () => {
            logger.info("Test message", { key: "value" });
            // Logger calls console in development mode
            expect(console.log).toHaveBeenCalled();
        });

        it("should call error with message", () => {
            logger.error("Error message");
            expect(console.error).toHaveBeenCalled();
        });

        it("should call warn with message", () => {
            logger.warn("Warning message");
            expect(console.warn).toHaveBeenCalled();
        });

        it("should call debug with message", () => {
            logger.debug("Debug message");
            expect(console.debug).toHaveBeenCalled();
        });
    });
});
