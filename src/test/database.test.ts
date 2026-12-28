/**
 * Database Repository Tests
 * 
 * Tests for profile database operations (CRUD, queries, transactions)
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { setupTestDb, teardownTestDb, clearTestData, canUseBetterSqlite3 } from './helpers/dbSetup';
import { createMockProfile } from './helpers/testUtils';
import {
    createProfile,
    getProfileById,
    getAllProfiles,
    updateProfile,
    deleteProfile,
} from '../main/database/profileRepository';

// WHY: In dev, better-sqlite3 may be rebuilt for Electron and become incompatible
// with the Node runtime running Vitest. In that case, skip DB-backed tests.
const describeDb = canUseBetterSqlite3 ? describe : describe.skip;

describeDb('Profile Repository', () => {
    let db: Database.Database;

    beforeEach(async () => {
        db = await setupTestDb();
    });

    afterEach(async () => {
        await teardownTestDb(db);
    });

    describe('CRUD Operations', () => {
        it('should create profile successfully', () => {
            const profile = createMockProfile({ name: 'New Show' });

            const id = createProfile(db, profile);

            expect(id).toBeDefined();
            expect(typeof id).toBe('string');
        });

        it('should retrieve profile by ID', () => {
            const profile = createMockProfile({ name: 'Test Show' });
            const id = createProfile(db, profile);

            const retrieved = getProfileById(db, id);

            expect(retrieved).toBeDefined();
            expect(retrieved?.name).toBe('Test Show');
            expect(retrieved?.showPrefix).toBe('TST');
        });

        it('should return null for non-existent profile', () => {
            const result = getProfileById(db, 'non-existent-id');

            expect(result).toBeNull();
        });

        it('should get all profiles', () => {
            createProfile(db, createMockProfile({ name: 'Show 1' }));
            createProfile(db, createMockProfile({ name: 'Show 2' }));
            createProfile(db, createMockProfile({ name: 'Show 3' }));

            const all = getAllProfiles(db);

            expect(all.length).toBe(3);
        });

        it('should update profile', () => {
            const profile = createMockProfile({ name: 'Original Name' });
            const id = createProfile(db, profile);

            const updated = { ...profile, name: 'Updated Name' };
            updateProfile(db, id, updated);

            const retrieved = getProfileById(db, id);
            expect(retrieved?.name).toBe('Updated Name');
        });

        it('should delete profile', () => {
            const profile = createMockProfile();
            const id = createProfile(db, profile);

            deleteProfile(db, id);

            const retrieved = getProfileById(db, id);
            expect(retrieved).toBeNull();
        });
    });

    describe('Complex Queries', () => {
        it('should handle profile with custom fields', () => {
            const profile = createMockProfile({
                metadata: {
                    // WHY: parserRegex was deprecated; parsing now uses source.filePattern.
                    renaming: {
                        holdingTemplate: '{showPrefix}_{year}{month}{day}.wav',
                        releaseTemplate: '{showPrefix}_{year}{month}{day}.wav',
                    },
                    map: { title: '', artist: '', cutId: '' },
                    cart: { categoryId: '', outcue: '' },
                    customFields: [
                        { id: '1', name: 'Sponsor', value: 'Test Sponsor' },
                        { id: '2', name: 'Episode', value: 'EP01' },
                    ],
                    additional: { album: '', year: '{year}', genre: 'Podcast', comment: '' },
                },
            });

            const id = createProfile(db, profile);
            const retrieved = getProfileById(db, id);

            expect(retrieved?.metadata.customFields).toBeDefined();
            expect(retrieved?.metadata.customFields?.length).toBe(2);
            expect(retrieved?.metadata.customFields?.[0].name).toBe('Sponsor');
        });

        it('should preserve JSON structure', () => {
            const profile = createMockProfile({
                source: {
                    type: 'sftp',
                    path: 'sftp://sftp.example.com:22/path',
                    credentials: { user: 'user', pass: 'pass' },
                    filePattern: '^.*\\.wav$',
                },
            });

            const id = createProfile(db, profile);
            const retrieved = getProfileById(db, id);

            expect(retrieved?.source.type).toBe('sftp');
            // WHY: In the current schema, host/port are encoded in `source.path`.
            const portMatch = retrieved?.source.path.match(/:(\d+)\//);
            expect(portMatch?.[1]).toBe('22');
        });
    });

    describe('Error Handling', () => {
        it('should handle duplicate IDs gracefully', () => {
            // Use a numeric ID for duplicate detection to work
            const profile = createMockProfile({ id: 999, name: 'Duplicate Test' });

            createProfile(db, profile);

            // Should throw when trying to insert with same ID
            expect(() => createProfile(db, profile)).toThrow(/already exists/);
        });

        it('should validate required fields', () => {
            const invalidProfile = {} as any;

            expect(() => createProfile(db, invalidProfile)).toThrow();
        });
    });

    describe('Performance', () => {
        it('should handle bulk inserts efficiently', () => {
            const startTime = Date.now();

            for (let i = 0; i < 100; i++) {
                createProfile(db, createMockProfile({ name: `Show ${i}` }));
            }

            const duration = Date.now() - startTime;

            // Should complete in under 1 second
            expect(duration).toBeLessThan(1000);

            const all = getAllProfiles(db);
            expect(all.length).toBe(100);
        });
    });
});
