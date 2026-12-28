/**
 * Tests for the download → job handoff.
 *
 * The bug these pin down: the FTP poller used to write download_history the
 * moment a file landed on disk, but the job was only created after the WHOLE
 * poll (every main file, then every promo) had finished. A restart in between
 * left a history row with no job, and dedupe then skipped that file forever
 * (this is what lost Music To You's Jul 6–9 episodes).
 *
 * Two halves are covered:
 *  1. ProfileEngine.handleFtpFiles records history only AFTER the job exists.
 *  2. resetStaleActiveJobs releases the history of jobs a restart interrupted,
 *     so the next poll/scan picks those files up again.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { setupTestDb, teardownTestDb, canUseBetterSqlite3 } from "./helpers/dbSetup";

// Holds the in-memory DB the mocked connection module hands out.
let testDb: any;

vi.mock("../main/database/connection", () => ({
  getConnection: () => testDb,
  closeConnection: vi.fn(),
  isStubDatabase: () => false,
  getDatabaseLoadError: () => null,
}));

// Import AFTER the mock so the repos bind to the mocked connection.
import { ProfileEngine } from "../main/engine/profile-engine";
import type { DownloadedFile } from "../main/engine/ftp-poller";
import { resetStaleActiveJobs, createJob } from "../main/database/repositories/jobRepo";
import { recordDownload, loadHistoryBatch } from "../main/database/repositories/historyRepo";

const describeDb = canUseBetterSqlite3 ? describe : describe.skip;

const MTIME = "2026-07-06T10:00:00.000Z";

/** A downloaded-file record as the poller hands it to the engine. */
const downloaded = (filename: string, extra: Partial<DownloadedFile> = {}): DownloadedFile => ({
  localPath: `C:\\tmp\\${filename}`,
  remotePath: `/shows/${filename}`,
  filename,
  remoteMtime: MTIME,
  // WHY true: skips the release_queue dedupe lookup, which is not under test.
  scheduledDedupePassed: true,
  ...extra,
});

/** Just enough profile for handleFtpFiles; promo off so no suffix lookup runs. */
const profile = { id: 1, name: "Test Show", promo: { enabled: false } } as any;

describeDb("download → job handoff", () => {
  beforeEach(async () => {
    testDb = await setupTestDb();
    // Jobs and history need a profile row to satisfy the FK.
    testDb
      .prepare("INSERT INTO profiles (name, active, config_json) VALUES (?, 1, '{}')")
      .run("Test Show");
  });

  afterEach(async () => {
    await teardownTestDb(testDb);
    testDb = undefined;
  });

  describe("ProfileEngine.handleFtpFiles", () => {
    /** Engine whose queue only records the enqueue, without running FFmpeg. */
    const makeEngine = (addJob: (...args: any[]) => unknown) => {
      const engine = new ProfileEngine() as any;
      engine.jobQueue.addJob = addJob;
      return engine;
    };

    it("records history only after the job has been queued", async () => {
      // Snapshot what history looked like at the instant the job was created.
      let historyAtEnqueue: boolean | null = null;
      const engine = makeEngine(() => {
        historyAtEnqueue = loadHistoryBatch(1, "main").byFilename.has("MTY_20260706.wav");
      });

      await engine.handleFtpFiles(profile, [downloaded("MTY_20260706.wav")]);

      expect(historyAtEnqueue).toBe(false);
      expect(
        loadHistoryBatch(1, "main").byFilenameAndMtime.has(`MTY_20260706.wav\0${MTIME}`)
      ).toBe(true);
    });

    it("records promo files under the promo source type", async () => {
      const engine = makeEngine(() => undefined);
      engine.buildPromoProfile = (p: unknown) => p;

      await engine.handleFtpFiles(profile, [downloaded("MTY_promo.wav", { isPromoFile: true })]);

      expect(loadHistoryBatch(1, "promo").byFilename.has("MTY_promo.wav")).toBe(true);
      expect(loadHistoryBatch(1, "main").byFilename.has("MTY_promo.wav")).toBe(false);
    });

    it("leaves no history behind when queueing the job fails", async () => {
      const engine = makeEngine(() => {
        throw new Error("database is locked");
      });

      await expect(
        engine.handleFtpFiles(profile, [downloaded("MTY_20260707.wav")])
      ).rejects.toThrow(/locked/);

      // WHY this matters: no history row means the next poll downloads it again.
      expect(loadHistoryBatch(1, "main").byFilename.size).toBe(0);
    });
  });

  describe("resetStaleActiveJobs", () => {
    const insertJob = (filename: string, status: string): number =>
      createJob({ profileId: 1, filename, status: status as any } as any);

    it("releases the download history of interrupted jobs", () => {
      recordDownload(1, "pending.wav", MTIME, "C:\\tmp\\pending.wav");
      recordDownload(1, "processing.wav", MTIME, "C:\\tmp\\processing.wav", "promo");
      insertJob("pending.wav", "pending");
      insertJob("processing.wav", "processing");

      expect(resetStaleActiveJobs()).toBe(2);

      expect(loadHistoryBatch(1, "main").byFilename.size).toBe(0);
      expect(loadHistoryBatch(1, "promo").byFilename.size).toBe(0);
    });

    it("keeps the history of jobs that finished or failed on their own", () => {
      recordDownload(1, "done.wav", MTIME, "C:\\tmp\\done.wav");
      recordDownload(1, "bad.wav", MTIME, "C:\\tmp\\bad.wav");
      insertJob("done.wav", "completed");
      // WHY failed stays: a genuinely bad file must not be re-fetched every restart.
      insertJob("bad.wav", "failed");

      expect(resetStaleActiveJobs()).toBe(0);

      const history = loadHistoryBatch(1, "main").byFilename;
      expect(history.has("done.wav")).toBe(true);
      expect(history.has("bad.wav")).toBe(true);
    });

    it("does not touch another profile's history for the same filename", () => {
      testDb
        .prepare("INSERT INTO profiles (name, active, config_json) VALUES (?, 1, '{}')")
        .run("Other Show");
      recordDownload(2, "shared.wav", MTIME, "C:\\tmp\\shared.wav");
      insertJob("shared.wav", "pending"); // belongs to profile 1

      resetStaleActiveJobs();

      expect(loadHistoryBatch(2, "main").byFilename.has("shared.wav")).toBe(true);
    });
  });
});
