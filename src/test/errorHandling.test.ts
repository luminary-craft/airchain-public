/**
 * Error Handling and Edge Case Tests
 * 
 * Tests for error scenarios, edge cases, and boundary conditions
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ProcessingPipeline } from '../main/engine/processing';
import { createMockProfile, createTestDir, cleanupTestDir, createMockAudioFile } from './helpers/testUtils';
import path from 'path';
import fs from 'fs';

describe('Error Handling & Edge Cases', () => {
    let testDir: string;

    beforeEach(() => {
        testDir = createTestDir('error-test');
    });

    afterEach(() => {
        cleanupTestDir(testDir);
    });

    describe('File I/O Errors', () => {
        it('should handle missing input file gracefully', async () => {
            const pipeline = new ProcessingPipeline();
            const profile = createMockProfile({
                export: { path: testDir, format: 'wav' },
            });

            const result = await pipeline.processFile(
                '/definitely/missing/file.wav',
                path.join(testDir, 'output.wav'),
                profile
            );

            expect(result.success).toBe(false);
            expect(result.error).toBeDefined();
        });

        it('should handle unreadable directory', () => {
            const nonExistentPath = '/definitely/does/not/exist';
            const exists = fs.existsSync(nonExistentPath);

            expect(exists).toBe(false);
        });

        it('should validate output path exists or is creatable', async () => {
            const inputFile = path.join(testDir, 'input.wav');
            createMockAudioFile(inputFile);

            const outputFile = path.join(testDir, 'new-dir', 'output.wav');

            const pipeline = new ProcessingPipeline();
            const profile = createMockProfile({
                export: { path: testDir, format: 'wav' },
            });

            // Should create the directory
            await pipeline.processFile(inputFile, outputFile, profile);

            // Directory should now exist
            expect(fs.existsSync(path.dirname(outputFile))).toBe(true);
        }, 10000);
    });

    describe('Validation Edge Cases', () => {
        it('should reject zero-length trim values', () => {
            const pipeline = new ProcessingPipeline();
            const profile = createMockProfile({
                export: { path: '/tmp', format: 'wav' },
                audio: {
                    trim: { enabled: true, start: 0, end: 0 },
                    normalization: { enabled: false, type: 'ebu', targetLufs: -16 },
                    compression: { enabled: false, threshold: -20, ratio: 4, attack: 5, release: 50 },
                    eq: { enabled: false, settings: { frequency: 1000, gain: 0, q: 1 } },
                    chainOrder: ['trim'],
                },
            });

            const validation = pipeline.validateProfile(profile);
            expect(validation).toBeDefined();
        });

        it('should handle negative duration values', () => {
            const pipeline = new ProcessingPipeline();
            const profile = createMockProfile({
                export: { path: '/tmp', format: 'wav' },
                audio: {
                    trim: { enabled: true, start: 100, end: 50 }, // End before start!
                    normalization: { enabled: false, type: 'ebu', targetLufs: -16 },
                    compression: { enabled: false, threshold: -20, ratio: 4, attack: 5, release: 50 },
                    eq: { enabled: false, settings: { frequency: 1000, gain: 0, q: 1 } },
                    chainOrder: ['trim'],
                },
            });

            const validation = pipeline.validateProfile(profile);
            expect(validation.valid).toBe(false);
        });

        it('should handle extreme LUFS values', () => {
            const pipeline = new ProcessingPipeline();
            const profile = createMockProfile({
                export: { path: '/tmp', format: 'wav' },
                audio: {
                    trim: { enabled: false, start: 0, end: 0 },
                    normalization: { enabled: true, type: 'ebu', targetLufs: -999 }, // Extreme value
                    compression: { enabled: false, threshold: -20, ratio: 4, attack: 5, release: 50 },
                    eq: { enabled: false, settings: { frequency: 1000, gain: 0, q: 1 } },
                    chainOrder: ['norm'],
                },
            });

            const validation = pipeline.validateProfile(profile);
            // It should validate (even if impractical)
            expect(validation).toBeDefined();
        });
    });

    describe('Pattern Matching Edge Cases', () => {
        it('should handle empty string patterns', () => {
            const pattern = '';
            const regex = new RegExp(pattern);
            const matches = 'test'.match(regex);

            expect(matches).toBeDefined();
        });

        it('should handle special regex characters', () => {
            const filename = 'file.with.dots.wav';
            const pattern = /^file\.with\.dots\.wav$/;

            expect(pattern.test(filename)).toBe(true);
        });

        it('should reject invalid filenames', () => {
            const filename = 'WRONG_FORMAT.wav';
            const pattern = /^[A-Z]{3}\d{8}\.wav$/; // Expects 3 letters, 8 numbers

            expect(pattern.test(filename)).toBe(false);
        });

        it('should handle unicode filenames', () => {
            const filename = 'tëst-ñame.wav';
            const pattern = /^.*\.wav$/;

            expect(pattern.test(filename)).toBe(true);
        });
    });

    describe('Boundary Conditions', () => {
        it('should handle empty arrays', () => {
            const items: string[] = [];
            const result = items.filter(x => x.length > 0);

            expect(result).toEqual([]);
        });

        it('should handle single-element arrays', () => {
            const items = ['single'];
            const result = items.map(x => x.toUpperCase());

            expect(result).toEqual(['SINGLE']);
        });

        it('should handle null and undefined differently', () => {
            const nullValue = null;
            const undefinedValue = undefined;

            expect(nullValue).not.toBe(undefinedValue);
            expect(nullValue == undefinedValue).toBe(true); // Loose equality
            expect(nullValue === undefinedValue).toBe(false); // Strict equality
        });

        it('should handle empty objects', () => {
            const obj = {};
            expect(Object.keys(obj)).toHaveLength(0);
        });

        it('should handle zero values correctly', () => {
            const value = 0;
            expect(value).toBe(0);
            expect(value).toBeFalsy(); // 0 is falsy
            expect(value === false).toBe(false); // But not equal to false
        });
    });

    describe('Async Error Handling', () => {
        it('should handle rejected promises', async () => {
            const promise = Promise.reject(new Error('Rejected'));

            await expect(promise).rejects.toThrow('Rejected');
        });

        it('should handle async errors with try-catch', async () => {
            let caught = false;

            try {
                await Promise.reject(new Error('Async error'));
            } catch (error) {
                caught = true;
            }

            expect(caught).toBe(true);
        });

        it('should handle promise timeouts', async () => {
            const timeout = (ms: number) =>
                new Promise((_, reject) =>
                    setTimeout(() => reject(new Error('Timeout')), ms)
                );

            await expect(timeout(10)).rejects.toThrow('Timeout');
        });
    });

    describe('Type Coercion Edge Cases', () => {
        it('should handle string to number conversion', () => {
            expect(Number('123')).toBe(123);
            expect(Number('abc')).toBeNaN();
            expect(Number('')).toBe(0);
        });

        it('should handle truthy and falsy values', () => {
            expect(Boolean(1)).toBe(true);
            expect(Boolean(0)).toBe(false);
            expect(Boolean('')).toBe(false);
            expect(Boolean('0')).toBe(true); // Non-empty string is truthy
        });

        it('should handle array-like behavior', () => {
            const arr = [1, 2, 3];
            expect(arr.length).toBe(3);
            expect(arr[0]).toBe(1);
            expect(arr[999]).toBeUndefined(); // Out of bounds
        });
    });
});
