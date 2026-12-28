/**
 * Quick Test Runner - Database Tests
 * Run a single test to see detailed error output
 */

import { describe, it, expect } from 'vitest';
import { setupTestDb, teardownTestDb, canUseBetterSqlite3 } from './helpers/dbSetup';
import { createMockProfile } from './helpers/testUtils';
import { createProfile, getProfileById } from '../main/database/profileRepository';

// WHY: In dev, better-sqlite3 may be rebuilt for Electron and become incompatible
// with the Node runtime running Vitest. In that case, skip DB-backed tests.
const describeDb = canUseBetterSqlite3 ? describe : describe.skip;

describeDb('Quick DB Test', () => {
    it('should create and retrieve a profile', async () => {
        const db = await setupTestDb();

        try {
            const profile = createMockProfile({ name: 'Test Show' });
            console.log('Mock profile created:', JSON.stringify(profile, null, 2));

            const id = createProfile(db, profile);
            console.log('Profile inserted with ID:', id);

            const retrieved = getProfileById(db, id);
            console.log('Retrieved profile:', JSON.stringify(retrieved, null, 2));

            expect(retrieved).toBeDefined();
            expect(retrieved?.name).toBe('Test Show');
        } catch (error) {
            console.error('Test error:', error);
            throw error;
        } finally {
            await teardownTestDb(db);
        }
    });
});
