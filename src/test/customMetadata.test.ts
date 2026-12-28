/**
 * Tests for Custom Field Metadata Injection
 * 
 * Written using TDD - defines behavior before implementation
 */

import { describe, it, expect } from 'vitest';
import { substituteTokens } from '../main/services/metadataTokens';
import type { CustomField } from '../shared/types';

describe('Custom Field Metadata', () => {
    const mockValues = {
        showPrefix: 'ITR',
        year: '2026',
        month: '01',
        day: '22',
    };

    describe('Token Substitution in Custom Fields', () => {
        it('should substitute single token', () => {
            const field: CustomField = {
                id: 'field-1',
                name: 'Sponsor',
                value: '{showPrefix} Radio Network',
            };

            const result = substituteTokens(field.value, mockValues);
            expect(result).toBe('ITR Radio Network');
        });

        it('should substitute multiple tokens', () => {
            const field: CustomField = {
                id: 'field-2',
                name: 'AirDate',
                value: '{year}-{month}-{day}',
            };

            const result = substituteTokens(field.value, mockValues);
            expect(result).toBe('2026-01-22');
        });

        it('should handle no tokens', () => {
            const field: CustomField = {
                id: 'field-3',
                name: 'Producer',
                value: 'Static Value',
            };

            const result = substituteTokens(field.value, mockValues);
            expect(result).toBe('Static Value');
        });
    });

    describe('Field Validation', () => {
        it('should accept valid field names', () => {
            const valid = ['Sponsor', 'Episode', 'Series_Name'];
            valid.forEach(name => {
                expect(/^[a-zA-Z0-9_]+$/.test(name)).toBe(true);
            });
        });

        it('should reject invalid field names', () => {
            const invalid = ['Spon sor', 'Episode!', 'Series-Name'];
            invalid.forEach(name => {
                expect(/^[a-zA-Z0-9_]+$/.test(name)).toBe(false);
            });
        });
    });

    describe('Integration Preparation', () => {
        it('should prepare fields for injection', () => {
            const fields: CustomField[] = [
                { id: '1', name: 'Sponsor', value: '{showPrefix} Network' },
                { id: '2', name: 'Date', value: '{year}-{month}-{day}' },
            ];

            const prepared = fields.map(f => ({
                name: f.name,
                value: substituteTokens(f.value, mockValues),
            }));

            expect(prepared).toEqual([
                { name: 'Sponsor', value: 'ITR Network' },
                { name: 'Date', value: '2026-01-22' },
            ]);
        });
    });
});
