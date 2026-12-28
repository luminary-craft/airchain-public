/**
 * Tests for resetStaleActiveJobs — marking jobs left in 'pending'/'processing'
 * by a crash or hard quit as failed at the next startup.
 *
 * WHY a dedicated file: jobRepo uses the singleton connection module, so we
 * mock it with an in-memory better-sqlite3 database. Like the other DB-backed
 * suites, this skips when the native module was rebuilt for Electron's ABI.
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

// Import AFTER the mock so jobRepo binds to the mocked connection.
import { resetStaleActiveJobs, createJob, getJobById } from "../main/database/repositories/jobRepo";

const describeDb = canUseBetterSqlite3 ? describe : describe.skip;

describeDb("resetStaleActiveJobs", () => {
    beforeEach(async () => {
        testDb = await setupTestDb();
        // Jobs need a profile row to satisfy the FK.
        testDb
            .prepare("INSERT INTO profiles (name, active, config_json) VALUES (?, 1, '{}')")
            .run("Test Show");
    });

    afterEach(async () => {
        await teardownTestDb(testDb);
        testDb = undefined;
    });

    const insertJob = (status: string): number =>
        createJob({
            profileId: 1,
            filename: `file-${status}.wav`,
            status: status as any,
        } as any);

    it("marks pending and processing jobs as failed with a restart message", () => {
        const pendingId = insertJob("pending");
        const processingId = insertJob("processing");

        const changed = resetStaleActiveJobs();

        expect(changed).toBe(2);
        for (const id of [pendingId, processingId]) {
            const job = getJobById(id);
            expect(job?.status).toBe("failed");
            expect(job?.errorMessage).toMatch(/restart/i);
        }
    });

    it("leaves completed and failed jobs untouched", () => {
        const completedId = insertJob("completed");
        const failedId = insertJob("failed");

        const changed = resetStaleActiveJobs();

        expect(changed).toBe(0);
        expect(getJobById(completedId)?.status).toBe("completed");
        // WHY: a pre-existing failed job must keep its original (absent) error message.
        const failedJob = getJobById(failedId);
        expect(failedJob?.status).toBe("failed");
        expect(failedJob?.errorMessage ?? "").not.toMatch(/restart/i);
    });

    it("returns 0 when there are no jobs at all", () => {
        expect(resetStaleActiveJobs()).toBe(0);
    });
});
