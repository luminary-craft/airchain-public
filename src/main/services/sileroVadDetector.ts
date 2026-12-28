/**
 * SileroVadDetector — ML-based voice activity detection using Silero VAD v5.
 *
 * WHY this exists:
 *   The DSP-based speech-end detector in PromoTagService (`detectSpeechEndWindowed`)
 *   analyzes temporal amplitude modulation in the speech band. It's fast and needs
 *   no models, but it's fragile on edge cases:
 *     - Soft female voices with quiet consonants
 *     - Rhythmic music in the speech band (drums, strummed guitar)
 *     - Files where speech and background have similar modulation characteristics
 *
 *   Silero VAD is a small (1.8 MB) pretrained neural network that directly outputs
 *   a speech probability for each frame. It handles all the above cases robustly
 *   because it's learned acoustic properties of speech, not heuristic proxies.
 *
 * How it works:
 *   1. FFmpeg is spawned to transcode the input file to 16 kHz mono Float32 PCM
 *      piped to stdout.
 *   2. The PCM is collected into a Float32Array.
 *   3. The array is iterated in 512-sample chunks (32 ms @ 16 kHz — the exact
 *      frame size Silero v5 expects).
 *   4. For each chunk, the ONNX session is run with the current state tensor
 *      (shape [2, 1, 128]) and produces a speech probability plus the next state.
 *   5. We track the trailing edge of the last frame whose probability exceeds
 *      the configured threshold and return that time.
 *
 * Model layout (Silero v5, confirmed via InferenceSession.inputNames):
 *   Inputs:
 *     input  — float32 [1, 512]   : audio frame
 *     state  — float32 [2, 1, 128]: combined LSTM h/c state
 *     sr     — int64   [1]        : sample rate (16000)
 *   Outputs:
 *     output — float32 [1, 1]     : speech probability (0..1)
 *     stateN — float32 [2, 1, 128]: next state
 *
 * Performance notes:
 *   - Model load is ~100–300 ms on first use; cached via the module-level session.
 *   - Inference is ~1–2 ms per 32 ms frame on a modern CPU, so a 60-second promo
 *     processes in well under a second (≈1900 frames).
 */
import path from "node:path";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { app } from "electron";
import * as ort from "onnxruntime-node";
// WHY not ffmpeg-static directly: its path points inside app.asar in a packaged
// build, which cannot be spawned. See utils/ffmpegBinary.ts.
import { ffmpegBinaryPath as ffmpegPath } from "../utils/ffmpegBinary";

// Silero v5 constants
const SAMPLE_RATE = 16000;
const FRAME_SAMPLES = 512; // 32 ms @ 16 kHz — hard-coded by the model
const STATE_DIMS: readonly number[] = [2, 1, 128];
const STATE_SIZE = 2 * 1 * 128;

/**
 * Module-level cached session.
 *
 * WHY module-level (not instance): model load is expensive (~200 ms) and the
 * session is thread-safe for sequential inference. We want a single process-wide
 * session that stays warm across promo files in the same run.
 */
let cachedSession: ort.InferenceSession | null = null;
let cachedSessionPromise: Promise<ort.InferenceSession> | null = null;
let modelPathFailed = false;

/**
 * Resolves the filesystem path to the Silero VAD ONNX model.
 *
 * Dev: compiled main lives at `out/main/index.cjs` → `__dirname = out/main`,
 *      so `../../resources/models/silero_vad.onnx` points to the project's
 *      bundled model file.
 *
 * Packaged: when electron-builder ships this app, add
 *   "build": { "extraResources": ["resources/models/silero_vad.onnx"] }
 * to package.json so the model is copied to `process.resourcesPath/models/`.
 * This function prefers that location first when running packaged.
 */
function resolveModelPath(): string | null {
  // Packaged path (when extraResources is configured)
  if (app.isPackaged) {
    const packaged = path.join(
      process.resourcesPath,
      "models",
      "silero_vad.onnx"
    );
    if (fs.existsSync(packaged)) return packaged;
  }

  // Dev path: from out/main back to project root
  const dev = path.join(__dirname, "..", "..", "resources", "models", "silero_vad.onnx");
  if (fs.existsSync(dev)) return dev;

  // Fallback: use app.getAppPath() which is the project root in dev
  const appRoot = path.join(app.getAppPath(), "resources", "models", "silero_vad.onnx");
  if (fs.existsSync(appRoot)) return appRoot;

  return null;
}

/**
 * Returns a ready InferenceSession, creating it on first use.
 * Concurrent callers share the same init promise.
 */
async function getSession(): Promise<ort.InferenceSession | null> {
  if (cachedSession) return cachedSession;
  if (modelPathFailed) return null;

  if (!cachedSessionPromise) {
    cachedSessionPromise = (async () => {
      const modelPath = resolveModelPath();
      if (!modelPath) {
        modelPathFailed = true;
        throw new Error(
          "Silero VAD model not found. Expected at resources/models/silero_vad.onnx"
        );
      }
      console.log(`[SileroVAD] Loading model from ${modelPath}`);
      const session = await ort.InferenceSession.create(modelPath, {
        // CPU-only: no GPU needed for a 1.8 MB model, keeps the detector portable
        executionProviders: ["cpu"],
        graphOptimizationLevel: "all",
      });
      console.log(
        `[SileroVAD] Model loaded (inputs: ${session.inputNames.join(", ")})`
      );
      cachedSession = session;
      return session;
    })();
  }

  try {
    return await cachedSessionPromise;
  } catch (err) {
    console.error("[SileroVAD] Failed to load model:", err);
    cachedSessionPromise = null;
    modelPathFailed = true;
    return null;
  }
}

/**
 * Reads a file as 16 kHz mono Float32 PCM via ffmpeg pipe.
 *
 * WHY Float32 directly (instead of s16le + conversion): ONNX Runtime wants
 * Float32Array for the model input anyway, and FFmpeg's f32le encoder gives
 * us sample-accurate output with no extra conversion step.
 *
 * WHY no bandpass filter: Silero VAD was trained on full-bandwidth 16 kHz audio.
 * The 500–2500 Hz bandpass that works for the DSP detector strips too many
 * spectral features the neural network relies on (harmonics, fricatives,
 * sibilants). Observed: bandpass dropped max prob from 0.408 to 0.021 — the
 * model couldn't recognize speech at all. Instead, we feed Silero the full
 * spectrum and use a lower threshold (0.3) to handle speech-over-music content.
 */
async function loadPcm(filePath: string): Promise<Float32Array | null> {
  if (!ffmpegPath) {
    console.warn("[SileroVAD] ffmpeg-static binary not found");
    return null;
  }

  return new Promise((resolve) => {
    const args = [
      "-i", filePath,
      "-ac", "1",
      "-ar", String(SAMPLE_RATE),
      "-f", "f32le",
      "-acodec", "pcm_f32le",
      "pipe:1",
    ];

    const proc = spawn(ffmpegPath!, args, { stdio: ["ignore", "pipe", "ignore"] });
    const chunks: Buffer[] = [];

    proc.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));

    proc.on("error", (err: Error) => {
      console.warn("[SileroVAD] FFmpeg spawn error:", err.message);
      resolve(null);
    });

    proc.on("close", (code: number | null) => {
      if (code !== 0) {
        console.warn(`[SileroVAD] FFmpeg exited with code ${code}`);
        resolve(null);
        return;
      }
      const buf = Buffer.concat(chunks);
      // Create a Float32Array view into the buffer's memory.
      // WHY copy: the buffer's underlying ArrayBuffer may be larger than
      // `buf.byteLength` (Node buffers are pooled), so slicing is required
      // for a clean view sized exactly to the PCM data.
      const samples = new Float32Array(buf.byteLength / 4);
      for (let i = 0; i < samples.length; i++) {
        samples[i] = buf.readFloatLE(i * 4);
      }
      resolve(samples);
    });
  });
}

/**
 * Detects the end time of the last speech region in an audio file.
 *
 * @param filePath   - Path to the audio file (any format FFmpeg can decode)
 * @param threshold  - Speech probability threshold (0..1). Default 0.3 is lower
 *                     than Silero's reference default of 0.5 because broadcast
 *                     promos have speech over music, which suppresses Silero's
 *                     confidence. Observed max prob on real promos: ~0.4.
 * @param minSpeechDurSec - Minimum accumulated speech (seconds) before accepting
 *                          the first speech frame. Default 0.25 s avoids latching
 *                          onto single-frame noise spikes.
 * @returns Seconds into the file where the last speech frame ends, or null if
 *          no speech was found or detection failed (caller falls back to DSP).
 */
export async function detectSpeechEndSilero(
  filePath: string,
  threshold = 0.3,
  minSpeechDurSec = 0.25
): Promise<number | null> {
  const session = await getSession();
  if (!session) return null;

  const pcm = await loadPcm(filePath);
  if (!pcm || pcm.length < FRAME_SAMPLES) {
    console.warn("[SileroVAD] PCM load failed or file too short");
    return null;
  }

  const totalFrames = Math.floor(pcm.length / FRAME_SAMPLES);
  const frameDurSec = FRAME_SAMPLES / SAMPLE_RATE;
  const minSpeechFrames = Math.max(1, Math.floor(minSpeechDurSec / frameDurSec));

  // State tensor: [2, 1, 128] zeros at t=0
  let stateData = new Float32Array(STATE_SIZE); // auto-zeroed
  const srTensor = new ort.Tensor("int64", BigInt64Array.from([BigInt(SAMPLE_RATE)]), [1]);

  let lastSpeechFrame = -1;
  let totalSpeechFrames = 0;
  let maxProb = 0;

  // Store per-frame probabilities for adaptive threshold fallback.
  // WHY: broadcast promos (speech over music) suppress Silero's confidence
  // so the primary threshold may find too few frames. Storing probs lets us
  // do a second pass with a content-adaptive threshold without re-running
  // inference. Cost: ~3 KB for a 26-second file (812 floats).
  const frameProbs = new Float32Array(totalFrames);

  for (let f = 0; f < totalFrames; f++) {
    const offset = f * FRAME_SAMPLES;
    const frameSlice = pcm.subarray(offset, offset + FRAME_SAMPLES);

    const inputTensor = new ort.Tensor("float32", frameSlice.slice(), [1, FRAME_SAMPLES]);
    const stateTensor = new ort.Tensor("float32", stateData, STATE_DIMS as number[]);

    let result: ort.InferenceSession.ReturnType;
    try {
      result = await session.run({
        input: inputTensor,
        state: stateTensor,
        sr: srTensor,
      });
    } catch (err) {
      console.warn(`[SileroVAD] Inference error at frame ${f}:`, err);
      return null;
    }

    const prob = (result.output.data as Float32Array)[0];
    frameProbs[f] = prob;
    // Copy next state so we can reuse it on the next iteration
    stateData = new Float32Array(result.stateN.data as Float32Array);

    if (prob > maxProb) maxProb = prob;

    if (prob >= threshold) {
      totalSpeechFrames++;
      if (totalSpeechFrames >= minSpeechFrames) {
        lastSpeechFrame = f;
      }
    }
  }

  // ── Adaptive threshold fallback for speech-over-music content ────────────
  // WHY: Silero VAD is trained on speech-vs-silence, not speech-vs-music.
  // On broadcast promos with background music, max probability may be ~0.4 —
  // only a few frames spike above the user threshold, often fewer than
  // minSpeechFrames. This adaptive pass uses a threshold relative to the
  // observed maximum, catching speech regions the fixed threshold missed.
  //
  // Guard: maxProb must exceed 0.1 to rule out truly speech-free files.
  if (lastSpeechFrame < 0 && maxProb > 0.1) {
    const adaptiveThreshold = maxProb * 0.5;
    const adaptiveMinFrames = Math.max(1, Math.floor(0.1 / frameDurSec)); // 0.1s = ~3 frames
    let adaptiveSpeechFrames = 0;

    console.log(
      `[SileroVAD] Primary threshold ${threshold} found only ${totalSpeechFrames} speech frames ` +
        `(need ${minSpeechFrames}) — retrying with adaptive threshold ${adaptiveThreshold.toFixed(3)}`
    );

    for (let f = 0; f < totalFrames; f++) {
      if (frameProbs[f] >= adaptiveThreshold) {
        adaptiveSpeechFrames++;
        if (adaptiveSpeechFrames >= adaptiveMinFrames) {
          lastSpeechFrame = f;
        }
      }
    }

    if (lastSpeechFrame >= 0) {
      totalSpeechFrames = adaptiveSpeechFrames;
      console.log(
        `[SileroVAD] Adaptive pass found ${adaptiveSpeechFrames} speech frames ` +
          `at threshold ${adaptiveThreshold.toFixed(3)}`
      );
    }
  }

  if (lastSpeechFrame < 0) {
    // INFO not WARN: this is the expected outcome on speech-over-music content
    // (broadcast promos with a music bed). The caller falls back to DSP, which
    // is the recommended detector for that content type. Logging at info level
    // keeps the operator console clean instead of looking like a failure.
    console.log(
      `[SileroVAD] Music-bed content detected — DSP fallback will run ` +
        `(max prob = ${maxProb.toFixed(3)}, threshold = ${threshold}, ` +
        `${totalSpeechFrames} frames cleared threshold, ${totalFrames} frames analyzed)`
    );
    return null;
  }

  // Trailing edge of the last speech frame
  const speechEndSec = (lastSpeechFrame + 1) * frameDurSec;
  console.log(
    `[SileroVAD] Speech end: ${speechEndSec.toFixed(2)}s ` +
      `(frame ${lastSpeechFrame}/${totalFrames}, max prob ${maxProb.toFixed(3)}, ` +
      `${totalSpeechFrames} speech frames)`
  );
  return speechEndSec;
}

/**
 * Test hook: resets the cached session so the next call reloads the model.
 * Used by unit tests only.
 */
export function __resetSileroSession(): void {
  cachedSession = null;
  cachedSessionPromise = null;
  modelPathFailed = false;
}
