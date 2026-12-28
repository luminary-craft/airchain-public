/**
 * speechRecognizer — finds where the host stops talking by actually
 * recognising the words (Whisper base.en via the whisper.cpp program).
 *
 * WHY this exists:
 *   The DSP heuristic and Silero VAD both guess at "speech vs music" from the
 *   sound's shape, and over a music bed they guess badly. Measured on 31 real
 *   promos with a known operator cue (Nov 2026): the DSP heuristic was a
 *   median 11.5 s early and usable on 3; word recognition was a median 0.9 s
 *   before the cue, usable on 24, and never meaningfully after it.
 *
 * How it works:
 *   1. FFmpeg resamples the promo to 16 kHz mono WAV (what Whisper expects).
 *   2. whisper-cli.exe transcribes it with DTW token timestamps and writes JSON.
 *   3. parseWhisperSpeechEnd() takes the time of the last SPOKEN word, ignoring
 *      the sound labels Whisper writes over music ("(upbeat music)", "♪").
 *
 * WHY a separate program rather than a library: same reasoning as FFmpeg. It
 * adds no npm dependencies, its memory is released when it exits, and a crash
 * in it cannot take the app (and the on-air schedule) down with it.
 *
 * Runtime files live in resources/whisper/, fetched and checksum-verified by
 * scripts/fetch-whisper.cjs. If they are missing, every function here returns
 * null and callers carry on exactly as they did before this module existed.
 *
 * Timing-critical flags (do not change without re-running the promo trial):
 *   -dtw base.en  token timestamps from cross-attention alignment
 *   -nfa          flash attention OFF — with it on, whisper.cpp silently skips
 *                 DTW and its fallback timings run up to 2 s late
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
// WHY not ffmpeg-static directly: its path points inside app.asar in a packaged
// build, which cannot be spawned. See utils/ffmpegBinary.ts.
import { ffmpegBinaryPath } from "../utils/ffmpegBinary";

const CLI_NAME = "whisper-cli.exe";
const MODEL_NAME = "ggml-base.en.bin";
/** DTW alignment preset; must match the model. */
const DTW_PRESET = "base.en";
/** A 60 s promo takes ~2-5 s. Anything near this is a hung process. */
const RECOGNITION_TIMEOUT_MS = 120_000;
/** Fewer recognised words than this is not a credible promo transcript. */
const MIN_SPOKEN_WORDS = 3;

export interface SpeechRecognitionResult {
  /** Seconds into the file where the last spoken word ends. */
  speechEndSec: number;
  /** The last few recognised words, for logs and the review detail. */
  lastWords: string;
  /** How many word tokens were recognised (a rough confidence signal). */
  wordCount: number;
}

/** Shape of the parts of whisper.cpp's `-ojf` JSON this module reads. */
interface WhisperToken {
  text?: string;
  offsets?: { from?: number; to?: number };
  /** DTW time in centiseconds; -1 when DTW did not run for this token. */
  t_dtw?: number;
}
interface WhisperJson {
  transcription?: Array<{ tokens?: WhisperToken[] }>;
}

/**
 * Extracts the end of speech from whisper.cpp's full JSON output.
 *
 * Pure and exported for tests. Three things it must get right, each seen on
 * real promos:
 *   - Special tokens ("[_BEG_]", "[_TT_1250]") carry no speech.
 *   - Whisper labels non-speech audio in the transcript: "[BLANK_AUDIO]",
 *     "[MUSIC PLAYING]", "(upbeat music)", "♪". Taking those as words put the
 *     end of speech up to 9 s late, in the music tail. Anything inside square
 *     or round brackets, and any music-note token, is dropped.
 *   - The last token is often punctuation; the time wanted is the last WORD's.
 *
 * @param json - parsed contents of the .json file whisper-cli writes
 * @returns the last spoken word's time, or null if no credible speech was found
 */
export function parseWhisperSpeechEnd(json: unknown): SpeechRecognitionResult | null {
  const segments = (json as WhisperJson | null)?.transcription;
  if (!Array.isArray(segments)) return null;

  const spoken: Array<{ text: string; timeSec: number }> = [];
  let bracketDepth = 0;

  for (const segment of segments) {
    for (const token of segment?.tokens ?? []) {
      const text = token?.text ?? "";
      if (!text || text.startsWith("[_")) continue; // special/timestamp token

      const opens = (text.match(/[[(]/g) ?? []).length;
      const closes = (text.match(/[\])]/g) ?? []).length;
      const insideLabel = bracketDepth > 0 || opens > 0;
      bracketDepth = Math.max(0, bracketDepth + opens - closes);
      if (insideLabel || text.includes("♪")) continue;

      // Prefer the DTW time; fall back to the decoder's own token end only if
      // DTW did not run (it is less accurate, but better than nothing).
      const timeSec =
        typeof token.t_dtw === "number" && token.t_dtw >= 0
          ? token.t_dtw / 100
          : typeof token.offsets?.to === "number"
            ? token.offsets.to / 1000
            : null;
      if (timeSec === null) continue;
      spoken.push({ text, timeSec });
    }
  }

  const words = spoken.filter((t) => /[A-Za-z0-9]/.test(t.text));
  if (words.length < MIN_SPOKEN_WORDS) return null;

  return {
    speechEndSec: words[words.length - 1].timeSec,
    lastWords: spoken
      .slice(-12)
      .map((t) => t.text)
      .join("")
      .trim(),
    wordCount: words.length,
  };
}

/**
 * Locates the whisper program and model.
 *
 * Packaged: electron-builder copies resources/whisper to
 * process.resourcesPath/whisper. Dev and tests: the project's own
 * resources/whisper (populated by `npm run whisper:fetch`).
 *
 * @returns absolute paths, or null when either file is missing
 */
export function resolveWhisperPaths(): { cli: string; model: string } | null {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "whisper") : null,
    path.join(__dirname, "..", "..", "resources", "whisper"),
    path.join(process.cwd(), "resources", "whisper"),
  ].filter((dir): dir is string => Boolean(dir));

  for (const dir of candidates) {
    const cli = path.join(dir, CLI_NAME);
    const model = path.join(dir, MODEL_NAME);
    if (fs.existsSync(cli) && fs.existsSync(model)) return { cli, model };
  }
  return null;
}

/**
 * Logs once at start-up whether speech recognition is available, so a build
 * that lost its whisper files says so plainly instead of quietly reviewing
 * promos with less information.
 */
export function verifyWhisperRuntime(): boolean {
  const paths = resolveWhisperPaths();
  if (!paths) {
    console.warn(
      "[SpeechRecognizer] whisper runtime or model not found — speech recognition is OFF. " +
        "Promo tag review will skip its speech checks. In a dev checkout run: npm run whisper:fetch"
    );
    return false;
  }
  console.log(`[SpeechRecognizer] Using ${paths.cli}`);
  return true;
}

/** Runs a program to completion; resolves false on error, non-zero exit, or timeout. */
const run = (command: string, args: string[], timeoutMs: number): Promise<boolean> =>
  new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const proc = spawn(command, args, { stdio: "ignore", windowsHide: true });
    const timer = setTimeout(() => {
      console.warn(`[SpeechRecognizer] ${path.basename(command)} timed out after ${timeoutMs} ms — killing it`);
      proc.kill();
      finish(false);
    }, timeoutMs);
    proc.on("error", (err) => {
      console.warn(`[SpeechRecognizer] Could not start ${path.basename(command)}:`, err.message);
      finish(false);
    });
    proc.on("close", (code) => finish(code === 0));
  });

/**
 * Recognises the speech in an audio file and returns where it ends.
 *
 * Never throws and never modifies the input. Returns null when recognition is
 * unavailable, fails, times out, or finds no credible speech; callers treat
 * null as "no opinion", not as "no speech".
 *
 * @param filePath - any audio file FFmpeg can decode (read-only)
 */
export async function recognizeSpeechEnd(filePath: string): Promise<SpeechRecognitionResult | null> {
  const paths = resolveWhisperPaths();
  if (!paths || !ffmpegBinaryPath) return null;

  let workDir: string | null = null;
  try {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), "airchain-whisper-"));
    const wav = path.join(workDir, "in.wav");
    const outStem = path.join(workDir, "out");

    // Whisper wants 16 kHz mono; promos arrive as 44.1 kHz stereo WAV/MP2/MP3.
    const resampled = await run(
      ffmpegBinaryPath,
      ["-v", "error", "-y", "-i", filePath, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav],
      RECOGNITION_TIMEOUT_MS
    );
    if (!resampled) {
      console.warn(`[SpeechRecognizer] Could not resample ${path.basename(filePath)}`);
      return null;
    }

    const recognised = await run(
      paths.cli,
      // See the header for why -dtw and -nfa are timing-critical.
      ["-m", paths.model, "-f", wav, "-l", "en", "-dtw", DTW_PRESET, "-nfa", "-ojf", "-of", outStem, "-np"],
      RECOGNITION_TIMEOUT_MS
    );
    if (!recognised) {
      console.warn(`[SpeechRecognizer] Recognition failed for ${path.basename(filePath)}`);
      return null;
    }

    const result = parseWhisperSpeechEnd(JSON.parse(fs.readFileSync(`${outStem}.json`, "utf8")));
    if (!result) {
      console.log(`[SpeechRecognizer] No credible speech found in ${path.basename(filePath)}`);
      return null;
    }
    console.log(
      `[SpeechRecognizer] Speech ends at ${result.speechEndSec.toFixed(2)}s ` +
        `(${result.wordCount} words) — "...${result.lastWords.slice(-60)}"`
    );
    return result;
  } catch (err) {
    console.warn("[SpeechRecognizer] Unexpected error (ignored):", err);
    return null;
  } finally {
    if (workDir) {
      try {
        fs.rmSync(workDir, { recursive: true, force: true });
      } catch {
        // Best-effort: the OS temp cleaner will get it.
      }
    }
  }
}
