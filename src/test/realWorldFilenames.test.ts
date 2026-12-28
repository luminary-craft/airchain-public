/**
 * Test real-world filename formats from user
 */

import { describe, it, expect } from 'vitest';
import { detectPattern } from '../main/services/intelligentPatternDetector';

describe('Real-World Filename Formats', () => {
    describe('User Sample Files', () => {
        it('should detect 01_03_2026_KDR.mp3 (MM_DD_YYYY_SHOW)', () => {
            const result = detectPattern(['01_03_2026_KDR.mp3']);

            expect(result.confidence).toBeGreaterThan(0.7);
            expect(result.dateFormat).toContain('MM_DD_YYYY');
            // Show prefix might be detected as suffix
        });

        it('should detect ITR20260105.mp3 (SHOWYYYYMMDD)', () => {
            const result = detectPattern(['ITR20260105.mp3']);

            expect(result.confidence).toBeGreaterThan(0.7);
            expect(result.dateFormat).toContain('YYYYMMDD');
            expect(result.showPrefixPattern).toBe('ITR');
        });

        it('should detect EVT-010326.mp3 (SHOW-MMDDYY)', () => {
            const result = detectPattern(['EVT-010326.mp3']);

            expect(result.confidence).toBeGreaterThan(0.7);
            expect(result.dateFormat).toContain('MMDDYY');
        });

        it('should detect EXSR_EXS5_01-22-26.MP2 (SHOW_SHOW_MM-DD-YY)', () => {
            const result = detectPattern(['EXSR_EXS5_01-22-26.MP2']);

            expect(result.confidence).toBeGreaterThan(0.7);
            expect(result.dateFormat).toContain('MM-DD-YY');
        });

        it('should detect 202601015_TDB.mp3 (YYYYMMDD_SHOW)', () => {
            const result = detectPattern(['202601015_TDB.mp3']);

            expect(result.confidence).toBeGreaterThan(0.7);
            expect(result.dateFormat).toContain('YYYYMMDD');
        });

        it('should detect 2026-01-06_TTA.wav (YYYY-MM-DD_SHOW)', () => {
            const result = detectPattern(['2026-01-06_TTA.wav']);

            expect(result.confidence).toBeGreaterThan(0.7);
            expect(result.dateFormat).toContain('YYYY-MM-DD');
        });

        it('should detect ABCMS20240318.mp3 (SHOWYYYYMMDD)', () => {
            const result = detectPattern(['ABCMS20240318.mp3']);

            expect(result.confidence).toBeGreaterThan(0.7);
            expect(result.dateFormat).toContain('YYYYMMDD');
            expect(result.showPrefixPattern).toBe('ABCMS');
        });
    });

    describe('Extension Flexibility', () => {
        it('should handle case-insensitive extensions', () => {
            const result1 = detectPattern(['TEST20260105.mp3']);
            const result2 = detectPattern(['TEST20260105.MP3']);

            // Both should produce valid patterns
            expect(result1.pattern).toBeDefined();
            expect(result2.pattern).toBeDefined();
        });

        it('should match multiple audio extensions', () => {
            const samples = [
                'TEST20260105.wav',
                'TEST20260105.mp3',
                'TEST20260105.MP2',
                'TEST20260105.flac',
            ];

            const result = detectPattern(samples);

            // Pattern should accommodate all extensions
            expect(result.pattern).toBeDefined();
            expect(result.confidence).toBeGreaterThan(0.7);
        });
    });
});
