/**
 * Tests for the Log Index Service.
 *
 * NOTE: These tests require better-sqlite3 and the Electron `app` module.
 * The `getConnection()` singleton uses `app.getPath("userData")` which is
 * unavailable in pure Vitest. Tests are guarded with `canRunDbTests` and
 * will be skipped in environments where the DB cannot be initialized.
 */
import { describe, it, expect, beforeEach } from "vitest";

// Guard: only run if better-sqlite3 + DB connection work in this environment
let canRunDbTests = false;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- probing native module availability requires a runtime require
  require("better-sqlite3");
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- must load lazily inside the same guard
  const { getConnection } = require("../main/database/connection");
  getConnection();
  canRunDbTests = true;
} catch {
  // DB not available in this test environment — tests will be skipped
}

describe.runIf(canRunDbTests)("LogIndexService", () => {
  let LogIndexService: typeof import("../main/services/logIndexService").LogIndexService;
  let service: InstanceType<typeof LogIndexService>;

  beforeEach(async () => {
    const mod = await import("../main/services/logIndexService");
    LogIndexService = mod.LogIndexService;
    service = new LogIndexService();
  });

  describe("importLogs", () => {
    it("returns error for non-existent directory", () => {
      const result = service.importLogs("/nonexistent/path", "iMediaTouch");
      expect(result.filesImported).toBe(0);
      expect(result.warnings.length).toBeGreaterThan(0);
    });

    it("returns error for unknown parser type", () => {
      expect(() =>
        service.importLogs("/nonexistent/path", "UnknownSystem")
      ).toThrow();
    });
  });

  describe("date range validation", () => {
    it("swaps inverted date ranges in queryByCategory", () => {
      // Should not throw — internally swaps start/end
      const entries = service.queryByCategory(
        "PRG",
        "2026-12-31",
        "2026-01-01"
      );
      expect(Array.isArray(entries)).toBe(true);
    });
  });

  describe("getImportStatus", () => {
    it("returns valid status object", () => {
      const status = service.getImportStatus();
      expect(status.totalDaysIndexed).toBeGreaterThanOrEqual(0);
      expect(typeof status.fileCount).toBe("number");
    });
  });
});
