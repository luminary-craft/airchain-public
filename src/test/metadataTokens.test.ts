/**
 * Tests for Metadata Token Substitution
 * 
 * Written FIRST using TDD methodology.
 * These tests define what we want the feature to do BEFORE we implement it.
 * 
 * Feature: Allow users to use {token} syntax in metadata fields
 * Example: Title: "{showPrefix} - {year}-{month}-{day}" → "ITR - 2026-01-22"
 */

import { describe, it, expect } from 'vitest';
import { substituteTokens } from '../main/services/metadataTokens';

describe('substituteTokens', () => {
    describe('Basic Token Replacement', () => {
        it('should replace {showPrefix} token', () => {
            const template = 'Show: {showPrefix}';
            const values = { showPrefix: 'ITR' };

            const result = substituteTokens(template, values);

            expect(result).toBe('Show: ITR');
        });

        it('should replace {year} token', () => {
            const template = 'Year: {year}';
            const values = { year: '2026' };

            const result = substituteTokens(template, values);

            expect(result).toBe('Year: 2026');
        });

        it('should replace {month} and {day} tokens', () => {
            const template = '{month}/{day}';
            const values = { month: '01', day: '22' };

            const result = substituteTokens(template, values);

            expect(result).toBe('01/22');
        });
    });

    describe('Multiple Token Replacement', () => {
        it('should replace multiple different tokens', () => {
            const template = '{showPrefix} - {year}-{month}-{day}';
            const values = {
                showPrefix: 'ITR',
                year: '2026',
                month: '01',
                day: '22',
            };

            const result = substituteTokens(template, values);

            expect(result).toBe('ITR - 2026-01-22');
        });

        it('should replace same token multiple times', () => {
            const template = '{showPrefix} ({showPrefix})';
            const values = { showPrefix: 'ABCMS' };

            const result = substituteTokens(template, values);

            expect(result).toBe('ABCMS (ABCMS)');
        });
    });

    describe('Missing Token Handling', () => {
        it('should keep token unchanged if value not provided', () => {
            const template = '{showPrefix} - {unknownToken}';
            const values = { showPrefix: 'ITR' };

            const result = substituteTokens(template, values);

            expect(result).toBe('ITR - {unknownToken}');
        });

        it('should handle empty values object', () => {
            const template = '{showPrefix}';
            const values = {};

            const result = substituteTokens(template, values);

            expect(result).toBe('{showPrefix}');
        });
    });

    describe('Edge Cases', () => {
        it('should handle empty template', () => {
            const template = '';
            const values = { showPrefix: 'ITR' };

            const result = substituteTokens(template, values);

            expect(result).toBe('');
        });

        it('should handle template with no tokens', () => {
            const template = 'Static text only';
            const values = { showPrefix: 'ITR' };

            const result = substituteTokens(template, values);

            expect(result).toBe('Static text only');
        });

        it('should handle malformed tokens (missing closing brace)', () => {
            const template = '{showPrefix - {year}';
            const values = { showPrefix: 'ITR', year: '2026' };

            const result = substituteTokens(template, values);

            // Should only replace valid tokens
            expect(result).toBe('{showPrefix - 2026');
        });

        it('should handle tokens with spaces (invalid)', () => {
            const template = '{show Prefix}';
            const values = { 'show Prefix': 'ITR' };

            const result = substituteTokens(template, values);

            // Tokens with spaces are invalid, should not be replaced
            expect(result).toBe('{show Prefix}');
        });

        it('should handle nested braces', () => {
            const template = '{{showPrefix}}';
            const values = { showPrefix: 'ITR' };

            const result = substituteTokens(template, values);

            // Should handle gracefully (results may vary)
            expect(typeof result).toBe('string');
        });
    });

    describe('Real-World Use Cases', () => {
        it('should work for title field', () => {
            const template = '{showPrefix} Episode - {month}/{day}/{year}';
            const values = {
                showPrefix: 'ITR',
                year: '2026',
                month: '01',
                day: '22',
            };

            const result = substituteTokens(template, values);

            expect(result).toBe('ITR Episode - 01/22/2026');
        });

        it('should work for description field', () => {
            const template = 'Broadcast on {month}-{day}-{year} by {showName}';
            const values = {
                showName: 'In Tune Radio',
                year: '2026',
                month: '01',
                day: '22',
            };

            const result = substituteTokens(template, values);

            expect(result).toBe('Broadcast on 01-22-2026 by In Tune Radio');
        });

        it('should work for originator field', () => {
            const template = '{showPrefix} Production Team';
            const values = { showPrefix: 'ABCMS' };

            const result = substituteTokens(template, values);

            expect(result).toBe('ABCMS Production Team');
        });
    });

    describe('Special Characters', () => {
        it('should handle tokens with underscores', () => {
            const template = '{show_prefix}';
            const values = { show_prefix: 'ITR' };

            const result = substituteTokens(template, values);

            expect(result).toBe('ITR');
        });

        it('should handle tokens with numbers', () => {
            const template = '{token123}';
            const values = { token123: 'value' };

            const result = substituteTokens(template, values);

            expect(result).toBe('value');
        });

        it('should preserve other special characters in template', () => {
            const template = '{showPrefix} - Episode #1 @ 9:00 AM';
            const values = { showPrefix: 'ITR' };

            const result = substituteTokens(template, values);

            expect(result).toBe('ITR - Episode #1 @ 9:00 AM');
        });
    });
});
