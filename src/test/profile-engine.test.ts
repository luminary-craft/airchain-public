/**
 * Profile Engine Tests
 * 
 * Tests for profile orchestration and file processing workflows
 */ import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ProfileEngine } from '../main/engine/profile-engine';
import { createMockProfile, createTestDir, cleanupTestDir, createMockAudioFile } from './helpers/testUtils';
import path from 'path';
import fs from 'fs';

describe('ProfileEngine', () => {
    let engine: ProfileEngine;
    let testDir: string;

    beforeEach(() => {
        engine = new ProfileEngine();
        testDir = createTestDir('profile-engine-test');
    });

    afterEach(() => {
        engine.stop();
        cleanupTestDir(testDir);
    });

    describe('Profile Lifecycle', () => {
        it('should start successfully with profiles', () => {
            const profiles = [
                createMockProfile({ id: 1, name: 'Show 1', active: true }),
                createMockProfile({ id: 2, name: 'Show 2', active: true }),
            ];

            expect(() => engine.start(profiles)).not.toThrow();

            const status = engine.getStatus();
            expect(status.running).toBe(true);
        });

        it('should skip inactive profiles', () => {
            const profiles = [
                createMockProfile({ id: 1, name: 'Active', active: true }),
                createMockProfile({ id: 2, name: 'Inactive', active: false }),
            ];

            const consoleSpy = vi.spyOn(console, 'log');
            engine.start(profiles);

            // Check that ANY call contains the inactive profile message
            const calls = consoleSpy.mock.calls;
            const hasInactiveMessage = calls.some(call =>
                call.some(arg => typeof arg === 'string' && arg.includes('Inactive') && arg.includes('inactive'))
            );

            expect(hasInactiveMessage).toBe(true);
            consoleSpy.mockRestore();
        });

        it('should stop gracefully', () => {
            const profile = createMockProfile({ active: true });
            engine.start([profile]);

            expect(engine.getStatus().running).toBe(true);

            engine.stop();

            const status = engine.getStatus();
            expect(status.running).toBe(false);
            expect(status.activeWatchers).toBe(0);
            expect(status.activePollers).toBe(0);
        });

        it('should update profile', () => {
            const profile = createMockProfile({ id: 1, name: 'Original', active: true });
            engine.start([profile]);

            const updatedProfile = createMockProfile({ id: 1, name: 'Updated', active: true });
            expect(() => engine.updateProfile(updatedProfile)).not.toThrow();
        });

        it('should remove profile', () => {
            const profile = createMockProfile({ id: 1, name: 'Test', active: true });
            engine.start([profile]);

            expect(() => engine.removeProfile(profile.id)).not.toThrow();
        });
    });

    describe('File Watching', () => {
        it('should start watcher for folder source', () => {
            const profile = createMockProfile({
                id: 1,
                active: true,
                source: {
                    type: 'folder',
                    path: testDir,
                    filePattern: '^.*\\.wav$',
                },
            });

            engine.start([profile]);

            const status = engine.getStatus();
            expect(status.activeWatchers).toBeGreaterThan(0);
        });

        it('should not start watcher for FTP source', () => {
            const profile = createMockProfile({
                id: 1,
                active: true,
                source: {
                    type: 'ftp',
                    path: 'ftp://test.com:21/test',
                    credentials: { user: 'test', pass: 'test' },
                    filePattern: '^.*\\.wav$',
                },
            });

            engine.start([profile]);

            const status = engine.getStatus();
            expect(status.activeWatchers).toBe(0);
            // Note: Pollers may not show up in status immediately as they're scheduled
        });
    });

    describe('Profile Validation', () => {
        it('should handle invalid profiles without crashing', () => {
            const invalidProfile = createMockProfile({
                id: 1,
                active: true,
                source: {
                    type: 'folder',
                    path: '/nonexistent/path',
                    filePattern: '', // Invalid: empty pattern
                },
            });

            // Should not throw even with invalid config
            expect(() => engine.start([invalidProfile])).not.toThrow();

            const status = engine.getStatus();
            expect(status.running).toBe(true);
        });

        it('should still add profile with validation errors', () => {
            const invalidProfile = createMockProfile({
                id: 1,
                active: true,
                source: {
                    type: 'folder',
                    path: '/nonexistent',
                    filePattern: '',
                },
            });

            engine.start([invalidProfile]);

            const status = engine.getStatus();
            expect(status.running).toBe(true);
        });
    });

    describe('Queue Management', () => {
        it('should have empty queue on start', () => {
            const profile = createMockProfile({ active: true });
            engine.start([profile]);

            const status = engine.getStatus();
            expect(status.queueLength).toBe(0);
        });

        it('should report queue status correctly', () => {
            engine.start([]);

            const status = engine.getStatus();
            expect(status.queueLength).toBeGreaterThanOrEqual(0);
            expect(status.processingCount).toBeGreaterThanOrEqual(0);
        });
    });

    describe('Multiple Profiles', () => {
        it('should handle multiple profiles simultaneously', () => {
            const profiles = [
                createMockProfile({ id: 1, name: 'Show 1', active: true }),
                createMockProfile({ id: 2, name: 'Show 2', active: true }),
                createMockProfile({ id: 3, name: 'Show 3', active: true }),
            ];

            expect(() => engine.start(profiles)).not.toThrow();

            const status = engine.getStatus();
            expect(status.running).toBe(true);
        });

        it('should restart cleanly when started multiple times', () => {
            const profiles1 = [createMockProfile({ id: 1 })];
            engine.start(profiles1);

            const profiles2 = [createMockProfile({ id: 2 })];
            engine.start(profiles2); // Should stop previous and start new

            expect(engine.getStatus().running).toBe(true);
        });
    });

    describe('Status Reporting', () => {
        it('should report correct status structure', () => {
            engine.start([]);

            const status = engine.getStatus();

            expect(status).toHaveProperty('running');
            expect(status).toHaveProperty('paused');
            expect(status).toHaveProperty('activeWatchers');
            expect(status).toHaveProperty('activePollers');
            expect(status).toHaveProperty('queueLength');
            expect(status).toHaveProperty('processingCount');
        });

        it('should toggle pause state', () => {
            const profile = createMockProfile({ active: true });
            engine.start([profile]);

            engine.pause();
            expect(engine.getStatus().paused).toBe(true);

            engine.resume();
            expect(engine.getStatus().paused).toBe(false);
        });
    });
});
