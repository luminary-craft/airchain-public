/**
 * Database Test Setup Helpers
 * 
 * Utilities for setting up in-memory test databases
 */

import { createRequire } from 'module';
import { runMigrations } from '../../main/database/migrator';

const require = createRequire(import.meta.url);

type BetterSqlite3Ctor = new (filename: string) => {
    close: () => void;
};

/**
 * Attempt to load better-sqlite3 in a way that won't crash the test runner.
 * WHY: When rebuilt for Electron, the native module can fail to load under Node.
 * In that case we fall back to `better-sqlite3-node`, a devDependency alias of
 * the same package whose binary is compiled for the Node ABI, so DB-backed
 * tests still run locally instead of silently skipping.
 */
const tryLoadBetterSqlite3 = (): BetterSqlite3Ctor | null => {
    for (const moduleName of ['better-sqlite3', 'better-sqlite3-node']) {
        try {
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            const mod = require(moduleName);
            const Ctor = (mod?.default ?? mod) as BetterSqlite3Ctor;
            // WHY: Loading can succeed while instantiation fails on ABI mismatch;
            // probe with an in-memory DB before trusting this candidate.
            new Ctor(':memory:').close();
            return Ctor;
        } catch {
            // Try the next candidate.
        }
    }
    return null;
};

/**
 * Indicates whether better-sqlite3 can be instantiated in the current runtime.
 * WHY: This repo rebuilds better-sqlite3 for Electron, which can make the native
 * binary incompatible with the Node.js runtime that runs Vitest.
 * When incompatible, tests that depend on an in-memory SQLite DB should be skipped
 * rather than crashing the whole suite.
 */
export const canUseBetterSqlite3: boolean = (() => {
    try {
        const BetterSqlite3 = tryLoadBetterSqlite3();
        if (!BetterSqlite3) return false;

        const db = new BetterSqlite3(':memory:');
        db.close();
        return true;
    } catch (error) {
        // eslint-disable-next-line no-console
        console.warn('[TestDb] better-sqlite3 is unavailable in this runtime. Skipping DB-backed tests.', error);
        return false;
    }
})();

/**
 * Create in-memory test database with all migrations
 */
export async function setupTestDb(): Promise<any> {
    if (!canUseBetterSqlite3) {
        throw new Error('better-sqlite3 is unavailable in this runtime');
    }

    const BetterSqlite3 = tryLoadBetterSqlite3();
    if (!BetterSqlite3) {
        throw new Error('better-sqlite3 failed to load');
    }

    const db = new BetterSqlite3(':memory:');

    // Run all migrations
    await runMigrations(db);

    return db;
}

/**
 * Teardown test database
 */
export async function teardownTestDb(db: any): Promise<void> {
    // WHY: If setup failed, some tests may call teardown with an undefined db.
    // We guard here to avoid masking the real root error.
    try {
        db?.close();
    } catch {
        // Ignore close errors in tests
    }
}

/**
 * Clear all data from test database (keep schema)
 */
export function clearTestData(db: any): void {
    db.exec('DELETE FROM jobs');
    db.exec('DELETE FROM profiles');
    db.exec('DELETE FROM release_queue');
}
