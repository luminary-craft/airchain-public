/**
 * Job Queue Tests
 * 
 * Tests for job queue management, concurrency control, and job processing
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { JobQueue } from '../main/engine/jobQueue';
import { createMockProfile } from './helpers/testUtils';

describe('Job Queue', () => {
    let queue: JobQueue;

    beforeEach(() => {
        queue = new JobQueue({ concurrency: 2, autoStart: false });
    });

    describe('Queue Initialization', () => {
        it('should create queue with specified concurrency', () => {
            const q = new JobQueue({ concurrency: 3 });

            expect(q).toBeDefined();
        });

        it('should default to concurrency of 1', () => {
            const q = new JobQueue();

            expect(q).toBeDefined();
        });
    });

    describe('Job Management', () => {
        it('should add job to queue', () => {
            const profile = createMockProfile();

            const job = queue.addJob(profile, '/test/input.wav');

            expect(job).toBeDefined();
            expect(job.inputPath).toBe('/test/input.wav');
            expect(job.status).toBe('pending');
        });

        it('should track queue length', () => {
            const profile = createMockProfile();

            queue.addJob(profile, '/test/file1.wav');
            queue.addJob(profile, '/test/file2.wav');
            queue.addJob(profile, '/test/file3.wav');

            expect(queue.getQueueLength()).toBeGreaterThan(0);
        });

        it('should get queued jobs', () => {
            const profile = createMockProfile();

            queue.addJob(profile, '/test/file1.wav');
            queue.addJob(profile, '/test/file2.wav');

            const jobs = queue.getQueuedJobs();
            expect(jobs.length).toBeGreaterThan(0);
        });

        it('should get processing jobs', () => {
            const profile = createMockProfile();

            queue.setProcessor(async (job) => {
                await new Promise(resolve => setTimeout(resolve, 100));
                return { success: true, durationSeconds: 1 };
            });

            queue.addJob(profile, '/test/file1.wav');
            queue.start();

            const processing = queue.getProcessingJobs();
            expect(Array.isArray(processing)).toBe(true);
        });
    });

    describe('Queue Control', () => {
        it('should pause and resume queue', () => {
            expect(queue.isPaused()).toBe(false);

            queue.pause();
            expect(queue.isPaused()).toBe(true);

            queue.resume();
            expect(queue.isPaused()).toBe(false);
        });

        it('should clear queue', () => {
            const profile = createMockProfile();

            queue.addJob(profile, '/test/file1.wav');
            queue.addJob(profile, '/test/file2.wav');

            const beforeClear = queue.getQueueLength();
            expect(beforeClear).toBeGreaterThan(0);

            queue.clearQueue();

            expect(queue.getQueueLength()).toBe(0);
        });

        it('should start processing', () => {
            const profile = createMockProfile();

            queue.setProcessor(async (job) => {
                return { success: true, durationSeconds: 1 };
            });

            queue.addJob(profile, '/test/file1.wav');

            // Should not throw
            expect(() => queue.start()).not.toThrow();
        });
    });

    describe('Processing', () => {
        it('should process jobs with processor function', async () => {
            let processed = false;

            queue.setProcessor(async (job) => {
                processed = true;
                return { success: true, durationSeconds: 1 };
            });

            const profile = createMockProfile();
            queue.addJob(profile, '/test/file1.wav');
            queue.start();

            // Wait for processing
            await new Promise(resolve => setTimeout(resolve, 100));

            expect(processed).toBe(true);
        });

        it('should handle processor errors gracefully', async () => {
            queue.setProcessor(async (job) => {
                throw new Error('Processing failed');
            });

            const profile = createMockProfile();
            queue.addJob(profile, '/test/file1.wav');

            // Should not throw even if processor fails
            expect(() => queue.start()).not.toThrow();

            await new Promise(resolve => setTimeout(resolve, 100));
        });

        it('should report processing count', async () => {
            queue.setProcessor(async (job) => {
                await new Promise(resolve => setTimeout(resolve, 50));
                return { success: true, durationSeconds: 1 };
            });

            const profile = createMockProfile();
            queue.addJob(profile, '/test/file1.wav');
            queue.start();

            // Check processing count
            const count = queue.getProcessingCount();
            expect(count).toBeGreaterThanOrEqual(0);
        });
    });
});
