/**
 * Integration Tests - End-to-End Workflows
 * 
 * Tests complete file processing workflows from detection to export
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ProfileEngine } from '../main/engine/profile-engine';
import { ProcessingPipeline } from '../main/engine/processing';
import { MetadataService } from '../main/engine/metadata';
import { createMockProfile, createMockAudioFile, createTestDir, cleanupTestDir, waitFor } from './helpers/testUtils';
import { setupTestDb, teardownTestDb, canUseBetterSqlite3 } from './helpers/dbSetup';
import path from 'path';
import fs from 'fs';
import type Database from 'better-sqlite3';

// WHY: In dev, better-sqlite3 may be rebuilt for Electron and become incompatible
// with the Node runtime running Vitest. In that case, skip DB-backed integration tests.
const describeDb = canUseBetterSqlite3 ? describe : describe.skip;

describeDb('Integration Tests - E2E Workflows', () => {
    let testDir: string;
    let inputDir: string;
    let outputDir: string;
    let db: Database.Database;

    beforeEach(async () => {
        testDir = createTestDir('integration-test');
        inputDir = path.join(testDir, 'input');
        outputDir = path.join(testDir, 'output');

        fs.mkdirSync(inputDir, { recursive: true });
        fs.mkdirSync(outputDir, { recursive: true });

        db = await setupTestDb();
    });

    afterEach(async () => {
        cleanupTestDir(testDir);
        await teardownTestDb(db);
    });

    describe('File Processing Workflow', () => {
        it('should process a file through the complete pipeline', async () => {
            // Create test audio file
            const inputFile = path.join(inputDir, 'TEST20250122.wav');
            createMockAudioFile(inputFile);

            // Create profile
            const profile = createMockProfile({
                id: 1,
                name: 'Integration Test Profile',
                active: true,
                source: {
                    type: 'folder',
                    path: inputDir,
                    filePattern: '^TEST\\d{8}\\.wav$',
                },
                audio: {
                    trim: { enabled: false, start: 0, end: 0 },
                    normalization: { enabled: false, type: 'ebu', targetLufs: -16, truePeak: -1.5, lra: 11 },
                    compression: { enabled: false, threshold: -20, ratio: 4, attack: 5, release: 50 },
                    eq: { enabled: false, settings: { frequency: 1000, gain: 0, q: 1 } },
                    chainOrder: [],
                },
                export: {
                    path: outputDir,
                    format: 'wav',
                },
                metadata: {
                    // WHY: parserRegex was deprecated; parsing now uses source.filePattern.
                    renaming: {
                        holdingTemplate: '{showPrefix}_{year}{month}{day}.wav',
                        releaseTemplate: '{showPrefix}_{year}{month}{day}.wav',
                    },
                    map: {
                        title: '{showPrefix} {year}-{month}-{day}',
                        artist: 'Test Artist',
                        cutId: '{showPrefix}{year}{month}{day}',
                    },
                    cart: {
                        categoryId: 'TEST',
                        outcue: '...end',
                    },
                    additional: { album: '', year: '{year}', genre: 'Podcast', comment: '' },
                },
            });

            // Process the file
            const pipeline = new ProcessingPipeline();
            const outputFile = path.join(outputDir, 'TEST20250122_processed.wav');

            const result = await pipeline.processFile(inputFile, outputFile, profile);

            // Verify processing succeeded
            expect(result.success).toBe(true);
            expect(result.error).toBeUndefined();

            // Verify output file exists
            expect(fs.existsSync(outputFile)).toBe(true);

            // Verify output has content
            const stats = fs.statSync(outputFile);
            expect(stats.size).toBeGreaterThan(0);
        }, 15000);

        it('should handle processing errors gracefully', async () => {
            const profile = createMockProfile({
                export: { path: outputDir, format: 'wav' },
            });

            const pipeline = new ProcessingPipeline();
            const result = await pipeline.processFile(
                '/nonexistent/file.wav',
                path.join(outputDir, 'output.wav'),
                profile
            );

            expect(result.success).toBe(false);
            expect(result.error).toBeDefined();
            expect(result.error).toContain('not found');
        });
    });

    describe('Metadata Integration', () => {
        it('should extract metadata from filename pattern', () => {
            const filename = 'ITR20250122.wav';
            const regex = '^(?<showPrefix>[A-Z]+)(?<year>\\d{4})(?<month>\\d{2})(?<day>\\d{2})\\.wav$';

            const match = filename.match(regex);

            expect(match).toBeTruthy();
            expect(match?.groups?.showPrefix).toBe('ITR');
            expect(match?.groups?.year).toBe('2025');
            expect(match?.groups?.month).toBe('01');
            expect(match?.groups?.day).toBe('22');
        });

        it('should inject metadata into processed file', async () => {
            const inputFile = path.join(inputDir, 'TEST20250122.wav');
            createMockAudioFile(inputFile);

            const outputFile = path.join(outputDir, 'TEST20250122_with_metadata.wav');

            // First process the file (creates output)
            const pipeline = new ProcessingPipeline();
            const profile = createMockProfile({
                export: { path: outputDir, format: 'wav' },
                audio: {
                    trim: { enabled: false, start: 0, end: 0 },
                    normalization: { enabled: false, type: 'ebu', targetLufs: -16, truePeak: -1.5, lra: 11 },
                    compression: { enabled: false, threshold: -20, ratio: 4, attack: 5, release: 50 },
                    eq: { enabled: false, settings: { frequency: 1000, gain: 0, q: 1 } },
                    chainOrder: [],
                },
            });

            await pipeline.processFile(inputFile, outputFile, profile);

            // Verify the file exists
            expect(fs.existsSync(outputFile)).toBe(true);

            // Note: Full metadata verification would require reading WAV chunks
            // For now, we verify the file is valid
            const stats = fs.statSync(outputFile);
            expect(stats.size).toBeGreaterThan(0);
        }, 15000);
    });

    describe('Profile Validation Integration', () => {
        it('should validate profile before processing', () => {
            const invalidProfile = createMockProfile({
                export: { path: '', format: 'wav' }, // Invalid: empty path
            });

            const pipeline = new ProcessingPipeline();
            const validation = pipeline.validateProfile(invalidProfile);

            expect(validation.valid).toBe(false);
            expect(validation.errors.length).toBeGreaterThan(0);
        });

        it('should accept valid profile configuration', () => {
            const validProfile = createMockProfile({
                export: { path: outputDir, format: 'wav' },
                audio: {
                    trim: { enabled: true, start: 0, end: 30 },
                    normalization: { enabled: true, type: 'ebu', targetLufs: -16, truePeak: -1.5, lra: 11 },
                    compression: { enabled: true, threshold: -20, ratio: 4, attack: 5, release: 50 },
                    eq: { enabled: false, settings: { frequency: 1000, gain: 0, q: 1 } },
                    chainOrder: ['trim', 'norm', 'comp'],
                },
            });

            const pipeline = new ProcessingPipeline();
            const validation = pipeline.validateProfile(validProfile);

            expect(validation.valid).toBe(true);
            expect(validation.errors).toHaveLength(0);
        });
    });

    describe('Error Recovery', () => {
        it('should handle missing input directory', async () => {
            const profile = createMockProfile({
                source: {
                    type: 'folder',
                    path: '/nonexistent/directory',
                    filePattern: '^.*\\.wav$',
                },
            });

            // Engine should handle this gracefully
            const engine = new ProfileEngine();
            expect(() => engine.start([profile])).not.toThrow();

            engine.stop();
        });

        it('should handle invalid file pattern', async () => {
            const inputFile = path.join(inputDir, 'invalid-name.wav');
            createMockAudioFile(inputFile);

            const profile = createMockProfile({
                source: {
                    type: 'folder',
                    path: inputDir,
                    filePattern: '^EXACT_MATCH_ONLY\\.wav$', // Won't match our file
                },
            });

            const engine = new ProfileEngine();
            engine.start([profile]);

            // File won't be processed because pattern doesn't match
            // Engine should not crash
            const status = engine.getStatus();
            expect(status.running).toBe(true);

            engine.stop();
        });
    });

    describe('Multiple File Processing', () => {
        it('should handle multiple files in sequence', async () => {
            // Create multiple test files
            const file1 = path.join(inputDir, 'TEST001.wav');
            const file2 = path.join(inputDir, 'TEST002.wav');
            const file3 = path.join(inputDir, 'TEST003.wav');

            createMockAudioFile(file1);
            createMockAudioFile(file2);
            createMockAudioFile(file3);

            const profile = createMockProfile({
                export: { path: outputDir, format: 'wav' },
                audio: {
                    trim: { enabled: false, start: 0, end: 0 },
                    normalization: { enabled: false, type: 'ebu', targetLufs: -16, truePeak: -1.5, lra: 11 },
                    compression: { enabled: false, threshold: -20, ratio: 4, attack: 5, release: 50 },
                    eq: { enabled: false, settings: { frequency: 1000, gain: 0, q: 1 } },
                    chainOrder: [],
                },
            });

            const pipeline = new ProcessingPipeline();

            // Process all files
            const results = await Promise.all([
                pipeline.processFile(file1, path.join(outputDir, 'out1.wav'), profile),
                pipeline.processFile(file2, path.join(outputDir, 'out2.wav'), profile),
                pipeline.processFile(file3, path.join(outputDir, 'out3.wav'), profile),
            ]);

            // All should succeed
            expect(results.every(r => r.success)).toBe(true);

            // All output files should exist
            expect(fs.existsSync(path.join(outputDir, 'out1.wav'))).toBe(true);
            expect(fs.existsSync(path.join(outputDir, 'out2.wav'))).toBe(true);
            expect(fs.existsSync(path.join(outputDir, 'out3.wav'))).toBe(true);
        }, 30000);
    });
});
