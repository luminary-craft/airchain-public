/**
 * Basic tests for Intelligent Pattern Detector
 * 
 * Note: This is a minimal test suite that covers the core functionality.
 * The pattern detector has complex edge-case handling that would require
 * extensive testing. For now, we test the happy path to ensure basic functionality.
 * 
 * TODO: Expand test coverage for all 8 date formats and edge cases
 */

import { describe, it, expect } from 'vitest';
import { detectPattern, testPattern } from '../main/services/intelligentPatternDetector';

describe('intelligentPatternDetector - Core Functionality', () => {
    it('should detect YYYYMMDD format with show prefix', () => {
        const samples = ['ITR20260122.mp3', 'ITR20260123.mp3', 'ITR20260124.mp3'];
        const result = detectPattern(samples);

        expect(result.dateFormat).toBe('YYYYMMDD');
        expect(result.showPrefixPattern).toBe('ITR');
        // When all samples share the same prefix, the detector emits it as a
        // literal escape rather than a variable capture group — this is correct
        // because a variable group would match wrong prefixes on the FTP server.
        expect(result.pattern).toContain('ITR');
        expect(result.pattern).toContain('(?<year>\\d{4})');
        expect(result.pattern).toContain('(?<month>\\d{2})');
        expect(result.pattern).toContain('(?<day>\\d{2})');
        expect(result.confidence).toBeGreaterThan(0.8);
    });

    it('should generate visual blocks', () => {
        const samples = ['ITR20260122.mp3', 'ITR20260123.mp3'];
        const result = detectPattern(samples);

        expect(result.blocks).toBeDefined();
        expect(result.blocks.length).toBeGreaterThan(0);

        const types = result.blocks.map(b => b.type);
        expect(types).toContain('showPrefix');
        expect(types).toContain('date');
        expect(types).toContain('extension');
    });

    it('should extract values from first sample', () => {
        const samples = ['ITR20260122.mp3'];
        const result = detectPattern(samples);

        expect(result.extractedGroups.showPrefix).toBe('ITR');
        expect(result.extractedGroups.year).toBeDefined();
        expect(result.extractedGroups.month).toBeDefined();
        expect(result.extractedGroups.day).toBeDefined();
    });

    it('testPattern should match valid filenames', () => {
        const pattern = '^(?<showPrefix>[A-Z]+)(?<year>\\d{4})(?<month>\\d{2})(?<day>\\d{2})\\.mp3$';
        const filename = 'ITR20260122.mp3';

        const result = testPattern(pattern, filename);

        expect(result.match).toBe(true);
        expect(result.extracted.showPrefix).toBe('ITR');
        expect(result.extracted.year).toBe('2026');
        expect(result.extracted.month).toBe('01');
        expect(result.extracted.day).toBe('22');
    });

    it('testPattern should handle non-matching filenames', () => {
        const pattern = '^(?<showPrefix>[A-Z]+)(?<year>\\d{4})(?<month>\\d{2})(?<day>\\d{2})\\.mp3$';
        const filename = 'invalid.mp3';

        const result = testPattern(pattern, filename);

        expect(result.match).toBe(false);
        expect(result.extracted).toEqual({});
    });

    it('should throw error for empty samples', () => {
        expect(() => detectPattern([])).toThrow('No sample files provided');
    });
});
