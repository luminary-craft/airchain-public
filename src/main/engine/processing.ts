/**
 * ProcessingPipeline - Executes FFmpeg audio processing.
 *
 * Features:
 * - Dynamic filter graph construction based on profile settings
 * - Progress events for UI feedback
 * - Duration detection
 * - Error handling with descriptive messages
 */
import fs from "node:fs";
import path from "node:path";
import ffmpeg from "fluent-ffmpeg";
// WHY not ffmpeg-static directly: its path points inside app.asar in a packaged
// build, which cannot be spawned. See utils/ffmpegBinary.ts.
import { ffmpegBinaryPath as ffmpegPath } from "../utils/ffmpegBinary";
import { getAudioDuration } from "../utils/audioDuration";
import type { IShowProfile } from "../../shared/types";
import { AudioProcessor } from "./audio-chain";

export interface ProcessingProgress {
  percent: number;
  currentTime: number;
  targetSize: number;
  timemark: string;
}

export interface ProcessingResult {
  success: boolean;
  inputPath: string;
  outputPath: string;
  durationSeconds: number;
  error?: string;
}

export type ProgressCallback = (progress: ProcessingProgress) => void;

export class ProcessingPipeline {
  private audioProcessor = new AudioProcessor();

  constructor() {
    if (!ffmpegPath) {
      throw new Error("ffmpeg-static binary not found. Please install ffmpeg-static.");
    }
    ffmpeg.setFfmpegPath(ffmpegPath);
  }

  /**
   * Gets the duration of an audio file in seconds.
   *
   * WHY the bundled ffmpeg and not ffprobe: Airchain ships ffmpeg only. A
   * machine without FFmpeg installed has no ffprobe, and every duration came
   * back as a failure there. See utils/audioDuration.ts.
   *
   * @param filePath - Audio file to measure
   * @returns Duration in seconds
   * @throws Error when the file cannot be opened or measured
   */
  async getDuration(filePath: string): Promise<number> {
    try {
      return await getAudioDuration(filePath);
    } catch (err) {
      throw new Error(`Failed to probe file: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Processes an audio file according to the profile settings.
   */
  async processFile(
    inputPath: string,
    outputPath: string,
    profile: IShowProfile,
    onProgress?: ProgressCallback
  ): Promise<ProcessingResult> {
    // Validate input file exists
    if (!fs.existsSync(inputPath)) {
      return {
        success: false,
        inputPath,
        outputPath,
        durationSeconds: 0,
        error: `Input file not found: ${inputPath}`,
      };
    }

    // Ensure output directory exists
    const outputDir = path.dirname(outputPath);
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    // Build the filter graph
    const filterGraph = this.audioProcessor.buildFilterGraph(profile);

    // Get input duration for progress calculation
    let inputDuration = 0;
    try {
      inputDuration = await this.getDuration(inputPath);
    } catch (err) {
      console.warn("[Processing] Could not determine input duration:", err);
    }

    return new Promise((resolve) => {
      const command = ffmpeg(inputPath);

      // Apply filter graph
      command.outputOptions(["-filter_complex", filterGraph, "-map", "[out]"]);

      // Set output codec based on format.
      // WHY explicit codec strings: fluent-ffmpeg can infer from extension, but being
      // explicit prevents silent fallbacks when the output path has an unexpected extension.
      const fmt = profile.export.format;
      const sampleRate = profile.export.wavSampleRate ?? 44100;
      const bitDepth   = profile.export.wavBitDepth   ?? "16";

      if (fmt === "wav") {
        // PCM codec: s16le = signed 16-bit little-endian, s24le = signed 24-bit little-endian.
        // 24-bit provides 8 dB more headroom — useful when the source chain is 24-bit.
        command.audioCodec(bitDepth === "24" ? "pcm_s24le" : "pcm_s16le");
        command.audioFrequency(sampleRate);
        command.audioChannels(2);
      } else if (fmt === "aiff") {
        // AIFF is the Mac-native equivalent of WAV.
        // Uses big-endian PCM (s16be / s24be) inside an IFF container.
        // WHY .format("aiff"): FFmpeg can infer from .aiff extension, but explicit is safer.
        command.audioCodec(bitDepth === "24" ? "pcm_s24be" : "pcm_s16be");
        command.audioFrequency(sampleRate);
        command.audioChannels(2);
        command.format("aiff");
      } else if (fmt === "flac") {
        // FLAC is lossless. The encoder stores bit depth automatically from the input stream.
        // Sample rate is respected; channels default to source (2 for stereo).
        command.audioCodec("flac");
        command.audioFrequency(sampleRate);
        command.audioChannels(2);
      } else if (fmt === "mp3") {
        // libmp3lame is the standard open-source MP3 encoder.
        // WHY no sample rate pin: lame auto-selects 44.1 kHz which is correct for MP3.
        command.audioCodec("libmp3lame");
        command.audioBitrate(`${profile.export.mp3Bitrate ?? "320"}k`);
      } else if (fmt === "aac") {
        // Native FFmpeg AAC encoder. Good quality from 192 kbps upward.
        // WHY no channel pin: AAC handles stereo automatically from the filter graph output.
        command.audioCodec("aac");
        command.audioBitrate(`${profile.export.aacBitrate ?? "192"}k`);
      } else if (fmt === "mp2") {
        // MP2 (MPEG-1 Audio Layer II) — legacy broadcast codec still required by some
        // older automation systems (e.g. Enco DAD installs pre-2010).
        command.audioCodec("mp2");
        command.audioBitrate(`${profile.export.mp3Bitrate ?? "320"}k`);
      } else {
        // Fallback: unknown format — write WAV so the file is always usable.
        console.warn(`[Processing] Unknown export format "${fmt}", falling back to WAV pcm_s16le`);
        command.audioCodec("pcm_s16le");
        command.audioFrequency(44100);
        command.audioChannels(2);
      }

      // Progress handler
      command.on("progress", (progress) => {
        const percent = inputDuration > 0 ? Math.min(100, progress.percent || 0) : 0;

        onProgress?.({
          percent,
          currentTime: progress.timemark ? parseTimemark(progress.timemark) : 0,
          targetSize: progress.targetSize || 0,
          timemark: progress.timemark || "00:00:00",
        });
      });

      // Error handler
      command.on("error", (err, stdout, stderr) => {
        console.error("[Processing] FFmpeg error:", err.message);
        if (stderr) {
          console.error("[Processing] FFmpeg stderr:", stderr);
        }

        resolve({
          success: false,
          inputPath,
          outputPath,
          durationSeconds: 0,
          error: err.message,
        });
      });

      // Success handler
      command.on("end", async () => {
        let outputDuration = 0;
        try {
          outputDuration = await this.getDuration(outputPath);
        } catch (err) {
          console.warn("[Processing] Could not determine output duration:", err);
        }

        console.log(
          `[Processing] Complete: ${path.basename(inputPath)} → ${path.basename(outputPath)} (${outputDuration.toFixed(1)}s)`
        );

        resolve({
          success: true,
          inputPath,
          outputPath,
          durationSeconds: outputDuration,
        });
      });

      // Start processing
      command.output(outputPath).run();
    });
  }

  /**
   * Validates that a profile's audio settings are valid for processing.
   */
  validateProfile(profile: IShowProfile): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    // Check export path
    if (!profile.export.path) {
      errors.push("Export path is not configured");
    }

    // Check trim values
    if (profile.audio.trim.enabled) {
      if (profile.audio.trim.start < 0) {
        errors.push("Trim start must be >= 0");
      }
      if (profile.audio.trim.end > 0 && profile.audio.trim.end <= profile.audio.trim.start) {
        errors.push("Trim end must be greater than trim start");
      }
    }

    // Check normalization values
    if (profile.audio.normalization.enabled) {
      if (profile.audio.normalization.targetLufs > 0) {
        errors.push("Target LUFS must be negative");
      }
      if (profile.audio.normalization.truePeak > 0) {
        errors.push("True peak must be negative");
      }
    }

    // Check compression values
    if (profile.audio.compression.enabled) {
      if (profile.audio.compression.ratio < 1) {
        errors.push("Compression ratio must be >= 1");
      }
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  }
}

/**
 * Parses FFmpeg timemark (HH:MM:SS.ms) to seconds.
 */
function parseTimemark(timemark: string): number {
  const parts = timemark.split(":");
  if (parts.length !== 3) return 0;

  const hours = parseInt(parts[0], 10) || 0;
  const minutes = parseInt(parts[1], 10) || 0;
  const seconds = parseFloat(parts[2]) || 0;

  return hours * 3600 + minutes * 60 + seconds;
}
