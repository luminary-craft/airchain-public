/**
 * JobQueue - Sequential processing queue for audio files.
 *
 * Features:
 * - FIFO queue for processing jobs
 * - Concurrent processing limit
 * - Job status tracking
 * - Error handling and retry support
 */
import type { IShowProfile, JobStatus } from "../../shared/types";
import { createJob, updateJobStatus, updateJobDuration } from "../database/repositories/jobRepo";
import { getEmailService } from "../services/emailService";

export interface QueuedJob {
  id: number;
  profileId: number;
  profile: IShowProfile;
  inputPath: string;
  status: JobStatus;
  addedAt: Date;
  startedAt?: Date;
  completedAt?: Date;
  error?: string;
  durationSeconds?: number;
  /**
   * True when this job is processing a promo file (detected via profile.promo.suffix).
   *
   * WHY this flag exists: processJob() runs the same audio pipeline for both main show
   * files and promo files. After processing completes, it needs to know whether to run
   * tag mixing — that step only applies to promo files, not main show files. Rather than
   * adding promo-specific state to IShowProfile, we carry this flag on the job itself.
   */
  isPromoFile?: boolean;
}

export type JobProcessor = (
  job: QueuedJob,
  onProgress: (percent: number) => void
) => Promise<{ success: boolean; durationSeconds: number; error?: string }>;

interface QueueOptions {
  /** Maximum concurrent jobs (default: 1) */
  concurrency?: number;
  /** Auto-start processing when jobs are added (default: true) */
  autoStart?: boolean;
}

export class JobQueue {
  private queue: QueuedJob[] = [];
  private processing: Map<number, QueuedJob> = new Map();
  private processor: JobProcessor | null = null;
  private paused = false;
  private options: Required<QueueOptions>;
  private jobIdCounter = 0;

  constructor(options?: QueueOptions) {
    this.options = {
      concurrency: options?.concurrency ?? 1,
      autoStart: options?.autoStart ?? true,
    };
  }

  /**
   * Sets the job processor function.
   */
  setProcessor(processor: JobProcessor): void {
    this.processor = processor;
  }

  /**
   * Adds a job to the queue.
   *
   * @param profile   - The show profile to use for processing
   * @param inputPath - Absolute path to the audio file to process
   * @param options   - Optional job metadata (e.g. isPromoFile for tag-mixing step)
   */
  addJob(
    profile: IShowProfile,
    inputPath: string,
    options?: { isPromoFile?: boolean }
  ): QueuedJob {
    // Create database record
    const dbJobId = createJob({
      profileId: profile.id,
      filename: inputPath.split(/[\\/]/).pop() || inputPath,
      durationSeconds: null,
      status: "pending",
      timestamp: new Date().toISOString(),
    });

    const job: QueuedJob = {
      id: dbJobId,
      profileId: profile.id,
      profile,
      inputPath,
      status: "pending",
      // Store timestamp as UTC ISO string to ensure consistent timezone handling across the app.
      // SQLite will store this as a string, and 'new Date(str)' in renderer will parse it correctly in local time.
      addedAt: new Date(),
      // Carry through the promo flag so processJob() knows to run tag mixing
      isPromoFile: options?.isPromoFile,
    };

    this.queue.push(job);
    console.log(`[JobQueue] Added job ${job.id}: ${inputPath}`);

    if (this.options.autoStart && !this.paused) {
      this.processNext();
    }

    return job;
  }

  /**
   * Starts processing jobs in the queue.
   */
  start(): void {
    this.paused = false;
    this.processNext();
  }

  /**
   * Pauses processing (current jobs will complete).
   */
  pause(): void {
    this.paused = true;
  }

  /**
   * Resumes processing.
   */
  resume(): void {
    this.paused = false;
    this.processNext();
  }

  /**
   * Processes the next job in the queue.
   */
  private async processNext(): Promise<void> {
    if (this.paused) return;
    if (!this.processor) {
      console.warn("[JobQueue] No processor set");
      return;
    }
    if (this.processing.size >= this.options.concurrency) {
      return;
    }
    if (this.queue.length === 0) {
      return;
    }

    const job = this.queue.shift()!;
    job.status = "processing";
    job.startedAt = new Date();
    this.processing.set(job.id, job);

    // Update database
    updateJobStatus(job.id, "processing");

    console.log(`[JobQueue] Processing job ${job.id}: ${job.inputPath}`);

    try {
      const result = await this.processor(job, (percent) => {
        // Progress callback - could emit events here
      });

      if (result.success) {
        job.status = "completed";
        job.durationSeconds = result.durationSeconds;
        updateJobStatus(job.id, "completed");
        updateJobDuration(job.id, result.durationSeconds);
        console.log(`[JobQueue] Completed job ${job.id}`);
      } else {
        job.status = "failed";
        job.error = result.error;
        updateJobStatus(job.id, "failed", result.error);
        console.error(`[JobQueue] Failed job ${job.id}: ${result.error}`);

        // Send email notification for processing error
        const filename = job.inputPath.split(/[\\/]/).pop() || job.inputPath;
        getEmailService().sendProcessingErrorAlert(
          job.profile,
          filename,
          result.error || "Unknown error"
        ).catch(err => {
          console.error("[JobQueue] Failed to send error notification:", err);
        });
      }
    } catch (err) {
      job.status = "failed";
      job.error = err instanceof Error ? err.message : String(err);
      updateJobStatus(job.id, "failed", job.error);
      console.error(`[JobQueue] Error in job ${job.id}:`, job.error);

      // Send email notification for processing error
      const filename = job.inputPath.split(/[\\/]/).pop() || job.inputPath;
      getEmailService().sendProcessingErrorAlert(
        job.profile,
        filename,
        job.error
      ).catch(notifyErr => {
        console.error("[JobQueue] Failed to send error notification:", notifyErr);
      });
    } finally {
      job.completedAt = new Date();
      this.processing.delete(job.id);

      // Process next job
      this.processNext();
    }
  }

  /**
   * Returns the current queue length.
   */
  getQueueLength(): number {
    return this.queue.length;
  }

  /**
   * Returns the number of jobs currently processing.
   */
  getProcessingCount(): number {
    return this.processing.size;
  }

  /**
   * Returns all jobs in the queue.
   */
  getQueuedJobs(): QueuedJob[] {
    return [...this.queue];
  }

  /**
   * Returns all jobs currently processing.
   */
  getProcessingJobs(): QueuedJob[] {
    return Array.from(this.processing.values());
  }

  /**
   * Clears all pending jobs from the queue.
   */
  clearQueue(): void {
    for (const job of this.queue) {
      updateJobStatus(job.id, "failed", "Cancelled");
    }
    this.queue = [];
  }

  /**
   * Checks if the queue is paused.
   */
  isPaused(): boolean {
    return this.paused;
  }
}
