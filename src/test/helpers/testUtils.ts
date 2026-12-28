/**
 * Test Utilities - Shared helpers for testing
 * 
 * Provides mock data creators, cleanup utilities, and common test setup.
 */

import fs from 'fs';
import path from 'path';
import type { IShowProfile, SourceConfig, AudioProcessingConfig, MetadataConfig } from '../../shared/types';

// WHY monotonic counter, not Date.now(): tests that create several profiles in
// the same millisecond collided on identical IDs once the DB suites were
// un-skipped (UNIQUE constraint on profiles.id).
let nextMockProfileId = Date.now();

/**
 * Create a mock profile for testing
 */
export function createMockProfile(overrides: Partial<IShowProfile> = {}): IShowProfile {
    const defaultProfile: IShowProfile = {
        id: nextMockProfileId++,
        name: 'Test Show',
        active: true, // WHY: `active` is required by IShowProfile and most engine flows assume it.
        showName: 'Test Show Name',
        showPrefix: 'TST',
        source: {
            type: 'ftp',
            path: 'ftp://test.example.com:21/test',
            credentials: { user: 'testuser', pass: 'testpass' },
            filePattern: '^TEST\\d{8}\\.wav$',
        } as SourceConfig,
        audio: {
            trim: { enabled: false, start: 0, end: 0 },
            normalization: { enabled: true, type: 'ebu', targetLufs: -16, truePeak: -1.5, lra: 11 },
            compression: { enabled: false, threshold: -20, ratio: 4, attack: 5, release: 50 },
            eq: { enabled: false, settings: { frequency: 1000, gain: 0, q: 1 } },
            chainOrder: ['trim', 'eq', 'comp', 'norm'],
        } as AudioProcessingConfig,
        metadata: {
            renaming: {
                holdingTemplate: '{showPrefix}_{year}{month}{day}.wav',
                releaseTemplate: '{showPrefix}_{year}{month}{day}.wav',
            },
            map: {
                title: '{showPrefix} - {year}{month}{day}',
                artist: 'Test Artist',
                cutId: '{showPrefix}{year}{month}{day}',
            },
            cart: {
                categoryId: 'TEST',
                outcue: '...end',
            },
            additional: { album: '', year: '{year}', genre: 'Podcast', comment: '' },
        } as MetadataConfig,
        export: {
            path: '/tmp/test-export',
            format: 'wav',
        },
        schedule: {
            enabled: false,
            frequency: 'weekly',
            daysOfWeek: [],
            airtime: '00:00',
            // NOTE: deliveryWindowHours removed — alert threshold is derived from
            // ReleaseConfig.hoursBefore in the engine (single source of truth).
        },
        promo: {
            enabled: false,
            suffix: '_promo',
        },
    };

    return { ...defaultProfile, ...overrides };
}

/**
 * Create temporary test directory
 */
export function createTestDir(name: string): string {
    const testDir = path.join(process.cwd(), 'test-temp', name);
    if (!fs.existsSync(testDir)) {
        fs.mkdirSync(testDir, { recursive: true });
    }
    return testDir;
}

/**
 * Clean up test directory
 */
export function cleanupTestDir(dir: string): void {
    if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

/**
 * Generate silent WAV file for testing (1 second, 44.1kHz, mono)
 */
export function createMockAudioFile(filePath: string): void {
    // Minimal valid WAV file header + 1 second of silence
    const sampleRate = 44100;
    const numChannels = 1;
    const bitsPerSample = 16;
    const duration = 1; // seconds

    const numSamples = sampleRate * duration;
    const dataSize = numSamples * numChannels * (bitsPerSample / 8);

    // WAV header
    const header = Buffer.alloc(44);

    // RIFF chunk
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + dataSize, 4);
    header.write('WAVE', 8);

    // fmt chunk
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16); // Chunk size
    header.writeUInt16LE(1, 20); // Audio format (PCM)
    header.writeUInt16LE(numChannels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(sampleRate * numChannels * bitsPerSample / 8, 28); // Byte rate
    header.writeUInt16LE(numChannels * bitsPerSample / 8, 32); // Block align
    header.writeUInt16LE(bitsPerSample, 34);

    // data chunk
    header.write('data', 36);
    header.writeUInt32LE(dataSize, 40);

    // Create silent data (all zeros)
    const data = Buffer.alloc(dataSize);

    // Write file
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, Buffer.concat([header, data]));
}

/**
 * Wait for a condition to be true (for async testing)
 */
export async function waitFor(
    condition: () => boolean | Promise<boolean>,
    timeout = 5000,
    interval = 100
): Promise<void> {
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
        if (await condition()) {
            return;
        }
        await new Promise(resolve => setTimeout(resolve, interval));
    }

    throw new Error('Timeout waiting for condition');
}
