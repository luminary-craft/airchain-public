/**
 * PromoTagService — Speech-end detection and tag mixing for promo files.
 *
 * Broadcast context:
 *   Promo files typically contain a host speaking over background music.
 *   After the host stops talking the background music continues for a few seconds.
 *   This service detects where the HOST stops talking and mixes in a pre-recorded
 *   station tag at that point, ducking (fading down) the background during the tag
 *   and fading it back up afterwards.
 *
 * Why a separate service (not inside audio-chain.ts or processing.ts):
 *   - Tag mixing requires a two-input FFmpeg command (promo + tag file)
 *   - The normal audio pipeline only knows about a single input file
 *   - Tag mixing is a post-processing content step, not an audio quality step
 *   - Keeping this isolated makes it testable and replaceable independently
 *
 * Detection architecture — spectral speech-band isolation + adaptive threshold:
 *
 *   The old volume-only approach measured total audio energy.  When background
 *   music plays at a level comparable to the voice, total energy never drops enough
 *   for silencedetect to trigger — the detector fires near the end of the file.
 *
 *   The improved approach isolates the speech frequency band FIRST, then detects:
 *
 *   1. Pass 1 — volumedetect on the speech-band (500–2500 Hz) filtered signal:
 *      measures the mean volume for diagnostic logging.
 *
 *   2. Pass 2 — temporal modulation analysis (raw PCM):
 *      FFmpeg outputs bandpass-filtered (500–2500 Hz) raw PCM samples.
 *      We compute RMS in 50 ms micro-windows, then the standard deviation
 *      of micro-window RMS over 1.5 s sliding macro-windows.
 *
 *      WHY modulation instead of energy level or spectral ratio:
 *        Energy threshold fails when music has the same level as speech in the
 *        speech band (observed: both read −22 to −24 dB).  Spectral ratio fails
 *        when the music has the same tilt as speech (observed: only 2 dB gap,
 *        and the ratio inverts during fadeout).
 *
 *        But speech has a property music does NOT: rapid amplitude modulation
 *        at the syllabic rate (3–7 Hz).  Each syllable creates a ~150–200 ms
 *        energy burst with dips between syllables.  This produces HIGH variance
 *        in short-window energy.  Music is smoother → LOW variance.
 *
 *   3. The modulation threshold is self-calibrated from the file's own data:
 *      median modulation of first 40% (speech) vs. post-70% music zone.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { app } from "electron";
import ffmpeg from "fluent-ffmpeg";
// WHY not ffmpeg-static directly: its path points inside app.asar in a packaged
// build, which cannot be spawned. See utils/ffmpegBinary.ts.
import { ffmpegBinaryPath as ffmpegPath } from "../utils/ffmpegBinary";
import { getAudioDuration } from "../utils/audioDuration";
import type {
  PromoTagMixConfig,
  SpeechEndDetectionEngine,
  TagMixReport,
} from "../../shared/types";
import { recognizeSpeechEnd } from "./speechRecognizer";

/**
 * Bandpass filter chain that isolates human speech frequencies.
 *
 * WHY 500–2500 Hz (narrower than the original 300–3000):
 *   - F1 formants (vowel openness): 300–800 Hz → captured at upper end
 *   - F2 formants (vowel frontness): 800–2500 Hz → core of this range
 *   - F3 formants (speaker identity): 2000–3000 Hz → captured at lower end
 *
 *   The narrower band cuts more music energy that leaks into the wider 300–3000 Hz
 *   window: guitar fundamentals (82–330 Hz), bass harmonics, and bright instruments
 *   above 2500 Hz. This increases the energy contrast between "speech present" and
 *   "speech absent" frames, making silencedetect more reliable.
 *
 *   WHY not even narrower: Below 500 Hz we lose some male F1 vowels; above 2500 Hz
 *   we lose F3 and some consonant energy. This range captures enough speech energy
 *   for presence detection while excluding the most problematic music harmonics.
 *
 * The filter string is used as a prefix for both volumedetect and silencedetect
 * passes so both operate on the same spectral slice.
 */
const SPEECH_BANDPASS_FILTER = "highpass=f=500,lowpass=f=2500";

/** Levels measured while mixing, handed back to processTagMix for its report. */
interface MixLevels {
  promoMeanDb?: number | null;
  tagMeanDb?: number | null;
}

export class PromoTagService {
  constructor() {
    // WHY: Must set ffmpeg path at construction time — same pattern as ProcessingPipeline.
    // ffmpeg-static bundles the binary; we just need to tell fluent-ffmpeg where it is.
    if (ffmpegPath) {
      ffmpeg.setFfmpegPath(ffmpegPath);
    } else {
      console.warn("[PromoTagService] ffmpeg-static binary not found");
    }
  }

  // ── Public API ────────────────────────────────────────────────────────────

  /**
   * Processes tag mixing for a promo file.
   *
   * Detects where the host's speech ends, mixes the configured tag file in at
   * that point with background ducking, and replaces the promo file in-place
   * with the mixed result.
   *
   * Returns a full report rather than a boolean so the automated review
   * (promoMixReview.ts) can tell a confident mix from a guess or a failure.
   * Never throws: every failure path returns a report with mixed=false and a
   * failureReason, and leaves the promo untouched.
   *
   * @param promoPath - Path to the processed promo WAV file (will be modified in-place)
   * @param config    - Tag mix configuration from the profile
   * @returns measurements of the mix; check `.mixed` for success
   */
  async processTagMix(promoPath: string, config: PromoTagMixConfig): Promise<TagMixReport> {
    const report: TagMixReport = {
      mixed: false,
      cueSource: "fallback",
      speechEndSec: null,
      insertionSec: null,
      promoDurationSec: null,
      tagDurationSec: null,
      outputDurationSec: null,
      promoMeanDb: null,
      tagMeanDb: null,
      outputMaxDb: null,
      outputNearClipRatio: null,
    };
    const fail = (reason: string): TagMixReport => {
      report.mixed = false;
      report.failureReason = reason;
      return report;
    };

    // Validate tag file exists before doing any work
    if (!config.tagFile || !fs.existsSync(config.tagFile)) {
      console.warn(
        `[PromoTagService] Tag file not found: "${config.tagFile}" — skipping tag mix`
      );
      return fail(`Tag file not found: ${config.tagFile || "(none configured)"}`);
    }

    if (!fs.existsSync(promoPath)) {
      console.warn(`[PromoTagService] Promo file not found: "${promoPath}" — skipping tag mix`);
      return fail(`Promo file not found: ${promoPath}`);
    }

    const tempOut = path.join(
      app.getPath("temp"),
      `promo_tagged_${Date.now()}_${path.basename(promoPath)}`
    );

    try {
      // Durations feed the "does the tag fit" review check. Best-effort: a probe
      // failure leaves them null and that check is skipped, not failed.
      report.promoDurationSec = await this.getDuration(promoPath).catch(() => null);
      report.tagDurationSec = await this.getDuration(config.tagFile).catch(() => null);

      let insertionTime: number;

      const usesStoredCue =
        (config.detection.method === "manual" || config.detection.method === "fixed") &&
        config.detection.manualCueSec != null;

      if (usesStoredCue) {
        // Manual or Fixed mode: use the user-specified cue point + insertion delay.
        // WHY: "manual" is set per-promo via the ToDo page; "fixed" is set once on the profile
        // and applied to every promo of this show (for consistently-structured promos).
        report.cueSource = config.detection.method === "fixed" ? "fixed" : "manual";
        insertionTime = config.detection.manualCueSec! + config.detection.insertionDelaySec;
        console.log(
          `[PromoTagService] ${config.detection.method === "fixed" ? "Fixed" : "Manual"} cue: ` +
            `${config.detection.manualCueSec}s + delay ${config.detection.insertionDelaySec}s = ` +
            `${insertionTime.toFixed(2)}s`
        );
        // A stored cue is only right while the promo keeps its usual shape.
        // Speech recognition tells the review whether the host is still
        // talking when the tag would start. Advisory: it never moves the cue.
        await this.addSecondOpinion(report, promoPath);
      } else {
        // Auto mode: detect where the host's speech ends
        const detected = await this.detectSpeechEnd(promoPath);

        if (detected !== null) {
          report.cueSource = "auto";
          report.engine = detected.engine;
          report.speechEndSec = detected.speechEnd;
          insertionTime = detected.speechEnd + config.detection.insertionDelaySec;
          console.log(
            `[PromoTagService] Speech end detected at ${detected.speechEnd.toFixed(2)}s + ` +
              `delay ${config.detection.insertionDelaySec}s = ${insertionTime.toFixed(2)}s`
          );
          // No cross-check here: speech recognition either produced this cue,
          // or it had no result and the older detector stood in (which the
          // review always holds for a person). Nothing better is left to ask.
        } else {
          // No speech-end detected — fall back to: (promo duration - 1s) + delay.
          // WHY: This gives a reasonable insertion near the end rather than failing entirely.
          // The automated review always flags a fallback cue, so a person hears
          // it before release even on an auto-approve profile.
          report.cueSource = "fallback";
          const promoDuration = report.promoDurationSec ?? (await this.getDuration(promoPath));
          const fallbackPoint = Math.max(0, promoDuration - 1.0);
          insertionTime = fallbackPoint + config.detection.insertionDelaySec;
          console.warn(
            `[PromoTagService] No speech end detected; falling back to ${fallbackPoint.toFixed(2)}s` +
              ` + delay = ${insertionTime.toFixed(2)}s`
          );
        }
      }
      report.insertionSec = insertionTime;

      // Write mixed output to a temp file, then atomically rename over the promo.
      // WHY temp file: if FFmpeg fails mid-write we don't corrupt the already-processed promo.
      const levels: MixLevels = {};
      const success = await this.mixTagIntoPromo(
        promoPath,
        config.tagFile,
        tempOut,
        insertionTime,
        config,
        levels
      );
      report.promoMeanDb = levels.promoMeanDb ?? null;
      report.tagMeanDb = levels.tagMeanDb ?? null;

      if (success) {
        // Measure the result BEFORE the rename so a measurement problem can
        // never leave a half-replaced promo. Both are best-effort.
        report.outputDurationSec = await this.getDuration(tempOut).catch(() => null);
        const outputVolume = await this.measureVolume(tempOut);
        report.outputMaxDb = outputVolume?.maxDb ?? null;
        report.outputNearClipRatio = outputVolume?.nearClipRatio ?? null;

        // Atomic replace: rename temp → promo (same volume = rename is a rename, not a copy)
        fs.renameSync(tempOut, promoPath);
        console.log(`[PromoTagService] Tag mixed successfully into: ${path.basename(promoPath)}`);
        report.mixed = true;
        return report;
      }

      // Mixing failed — clean up temp and leave promo untouched
      this.cleanupTemp(tempOut);
      return fail("FFmpeg could not mix the tag into the promo (see log).");
    } catch (err) {
      console.error("[PromoTagService] Unexpected error during tag mix:", err);
      this.cleanupTemp(tempOut);
      return fail(
        `Unexpected error during tag mix: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  /**
   * Generates a non-destructive preview mix of a promo + tag at the given insertion point.
   *
   * Unlike processTagMix:
   *   - No speech detection is performed — insertionSec is used directly
   *   - The source promo is NOT modified
   *   - The caller supplies the output path and is responsible for cleanup
   *
   * @param promoPath    - Source promo file (read-only)
   * @param tagPath      - Tag file to mix in
   * @param outputPath   - Destination for the mixed WAV (caller cleans up)
   * @param insertionSec - Exact insertion time in seconds (no delay is added)
   * @param config       - Mixing parameters (duck levels, attack/release, gain)
   * @returns true on success, false on failure
   */
  async previewMix(
    promoPath: string,
    tagPath: string,
    outputPath: string,
    insertionSec: number,
    config: PromoTagMixConfig
  ): Promise<boolean> {
    return this.mixTagIntoPromo(promoPath, tagPath, outputPath, insertionSec, config);
  }

  // ── Private helpers ───────────────────────────────────────────────────────

  /**
   * Finds where the host's speech ends in a promo.
   *
   * @param filePath - the promo (read-only)
   * @returns the end of speech and which detector found it ("whisper" normally,
   *          "dsp" when it stood in), or null if neither found anything; the
   *          caller then falls back to the end of the file.
   */
  private async detectSpeechEnd(
    filePath: string
  ): Promise<{ speechEnd: number; engine: SpeechEndDetectionEngine } | null> {
    // Speech recognition is the only automatic method (Dec 2026). WHY: it
    // finds the host's last WORD, so a loud music bed or a breath before the
    // closing line cannot fool it. The two older choices (DSP modulation and
    // Silero) were removed from the show editor after DSP put a tag on top
    // of a closing sentence; Silero found nothing on music-bed promos and
    // handed off to DSP anyway. A show still saved with either one is simply
    // treated as automatic, so `config.detection.engine` is no longer read.
    const recognised = await recognizeSpeechEnd(filePath);
    if (recognised) return { speechEnd: recognised.speechEndSec, engine: "whisper" };

    // Stand-in when recognition is unavailable (runtime files missing) or
    // hears no words it trusts. Better than no cue at all, but known to be
    // early over music, so the review holds every promo placed this way.
    console.warn(
      "[PromoTagService] Speech recognition gave no result. Using the signal-based " +
        "detector as a stand-in; this promo will be held for a person to check."
    );
    const dsp = await this.detectSpeechEndWindowed(filePath);
    return dsp === null ? null : { speechEnd: dsp, engine: "dsp" };
  }

  /**
   * Adds speech recognition's "where does the host stop" to the report, as a
   * cross-check for a STORED cue (fixed or manual).
   *
   * WHY only stored cues: a stored cue is right only while the promo keeps its
   * usual shape, and recognition can tell the review when the host is still
   * talking where the tag starts. Automatic cues already come from
   * recognition, so there is nothing independent to compare them with.
   *
   * Advisory: it never moves the cue. Leaves the report untouched when
   * recognition has no result; the review then skips its cross-checks rather
   * than failing them.
   */
  private async addSecondOpinion(report: TagMixReport, filePath: string): Promise<void> {
    try {
      const recognised = await recognizeSpeechEnd(filePath);
      if (!recognised) return;
      report.secondOpinionSec = recognised.speechEndSec;
      report.secondOpinionEngine = "whisper";
      report.secondOpinionWords = recognised.lastWords;
    } catch (err) {
      // A cross-check must never break the mix it is checking.
      console.warn("[PromoTagService] Second-opinion detection failed (ignored):", err);
    }
  }

  /**
   * Detects speech end using temporal amplitude modulation analysis.
   *
   * Speech has rapid amplitude modulation at the syllabic rate (3–7 Hz) — each
   * syllable is a ~150–200 ms energy burst with dips between. This produces HIGH
   * variance in short-window energy. Background music is smoother → LOW variance.
   *
   * Improvements over prior version (per external code review):
   *   1. Calibration zones: first 60% for speech, last 20% for music — works for
   *      promos where speech runs 75–80% of the file without polluting music ref.
   *   2. Biased threshold: weighted 75% speech / 25% music — requires stronger
   *      modulation to classify as speech, so music with rhythm doesn't qualify.
   *   3. Post-processing confirmation: a high-mod window only counts as speech if
   *      followed by ≥0.4 s of sustained low modulation. This eliminates isolated
   *      music transients that would otherwise push detection late.
   *
   * @param filePath - Path to the audio file
   * @returns Seconds where speech ends, or null if not detected
   */
  private async detectSpeechEndWindowed(
    filePath: string
  ): Promise<number | null> {
    const MICRO_SEC = 0.05;   // 50 ms micro-windows — captures syllable-level dynamics
    const MACRO_SEC = 1.5;    // 1.5 s macro-windows — covers 5–10 syllables for stable modulation
    const SAMPLE_RATE = 16000;

    const duration = await this.getDuration(filePath);
    if (duration <= 0) return null;

    // Capture in a local const so TypeScript narrows the type inside the closure
    const ffmpegBin = ffmpegPath;
    if (!ffmpegBin) {
      console.warn("[PromoTagService] ffmpeg path not available");
      return null;
    }

    const samplesPerMicro = Math.floor(SAMPLE_RATE * MICRO_SEC);
    const macroSize = Math.floor(MACRO_SEC / MICRO_SEC);

    return new Promise((resolve) => {
      const args = [
        "-i", filePath,
        "-af", SPEECH_BANDPASS_FILTER,
        "-ac", "1",
        "-ar", String(SAMPLE_RATE),
        "-f", "s16le",
        "pipe:1",
      ];

      const proc = spawn(ffmpegBin, args, { stdio: ["ignore", "pipe", "ignore"] });

      const chunks: Buffer[] = [];
      proc.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));

      proc.on("error", (err: Error) => {
        console.warn("[PromoTagService] FFmpeg spawn error:", err.message);
        resolve(null);
      });

      proc.on("close", (code: number | null) => {
        if (code !== 0) {
          console.warn(`[PromoTagService] FFmpeg PCM exited with code ${code}`);
          resolve(null);
          return;
        }

        const pcmData = Buffer.concat(chunks);
        const numSamples = Math.floor(pcmData.length / 2);
        const numMicro = Math.floor(numSamples / samplesPerMicro);

        if (numMicro < macroSize + 4) {
          console.warn(`[PromoTagService] Too few micro-windows (${numMicro})`);
          resolve(null);
          return;
        }

        // ── Step 1: micro-window RMS (dB) ───────────────────────────────────
        const microRms: number[] = [];
        for (let w = 0; w < numMicro; w++) {
          let sumSq = 0;
          const byteOff = w * samplesPerMicro * 2;
          for (let i = 0; i < samplesPerMicro; i++) {
            const s = pcmData.readInt16LE(byteOff + i * 2) / 32768;
            sumSq += s * s;
          }
          const rms = Math.sqrt(sumSq / samplesPerMicro);
          microRms.push(rms > 0 ? 20 * Math.log10(rms) : -100);
        }

        // ── Step 2: macro-window modulation (std dev) + mean level ──────────
        const halfMacro = Math.floor(macroSize / 2);
        const modulation: number[] = [];
        const macroMeanLevel: number[] = [];

        for (let center = halfMacro; center < numMicro - halfMacro; center++) {
          const slice = microRms.slice(center - halfMacro, center + halfMacro);
          const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
          const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / slice.length;
          modulation.push(Math.sqrt(variance));
          macroMeanLevel.push(mean);
        }

        // ── Step 3: fadeout detection ───────────────────────────────────────
        // Fadeout has high modulation (sharp energy drop) that would fool the
        // detector. Exclude windows where mean energy is below −30 dB.
        const FADEOUT_FLOOR_DB = -30;
        let fadeoutStart = modulation.length;
        for (let i = modulation.length - 1; i >= 0; i--) {
          if (macroMeanLevel[i] >= FADEOUT_FLOOR_DB) {
            fadeoutStart = i + 1;
            break;
          }
        }

        // ── Step 4: IMPROVED calibration ────────────────────────────────────
        // First 60% → speech reference (captures full speech even in long promos).
        // Last 20% → music reference (guaranteed pure music if speech < 80%).
        // Biased threshold: weighted toward speech median, requiring stronger
        // modulation to qualify — this counters music with rhythm that produces
        // "almost enough" variance.
        const speechEndIdx = Math.floor(modulation.length * 0.6);
        const sortedSpeech = modulation.slice(0, speechEndIdx).slice().sort((a, b) => a - b);
        const speechModMedian = sortedSpeech[Math.floor(sortedSpeech.length / 2)];

        const musicRefStart = Math.floor(modulation.length * 0.8);
        // WHY the same halfMacro backoff used for safeEnd (step 5): the sliding
        // macro-window centered within halfMacro of fadeoutStart straddles the
        // speech→silence boundary. Those windows have artificially HIGH modulation
        // because the window captures a sharp energy crash (not real content
        // variance). Without this backoff the music reference zone collects those
        // artifact windows and reports an inflated musicModMedian — which biases
        // the threshold up and excludes real speech from detection.
        // Observed failure: on a female-voice promo, musicModMedian was 6.97 from
        // the straddle artifact (true music tail was ~2-3), pushing threshold to
        // 6.20 when real speech only reached 4.3-5.7. Detection fired at the
        // last brief modulation peak (~4s before actual speech end).
        const musicRefEnd = Math.min(
          Math.max(0, fadeoutStart - halfMacro),
          modulation.length
        );
        const musicSlice = modulation.slice(musicRefStart, musicRefEnd);
        const sortedMusic = musicSlice.slice().sort((a, b) => a - b);
        const musicModMedian = musicSlice.length >= 2
          ? sortedMusic[Math.floor(sortedMusic.length / 2)]
          : speechModMedian * 0.4;

        // Calibration sanity check: the biased-threshold formula assumes
        // speechMod > musicMod. If that inverts, the formula produces a
        // threshold ABOVE the speech distribution, causing the detector to
        // miss real speech. Fall back to a fixed fraction of the speech
        // median instead, and log loudly so the issue is visible.
        //
        // WHY fraction 0.85: we want a threshold slightly below the speech
        // median so roughly 50-60% of speech windows qualify. Too low and
        // music transients pollute the signal; too high and soft speech is
        // missed. 0.85 was chosen empirically on the same failing file.
        let modThreshold: number;
        if (musicModMedian >= speechModMedian) {
          modThreshold = speechModMedian * 0.85;
          console.warn(
            `[PromoTagService] Calibration inversion: music mod (${musicModMedian.toFixed(2)}) ` +
              `>= speech mod (${speechModMedian.toFixed(2)}). This usually means the file has ` +
              `rhythmic music in the speech band (drums/strumming) or a soft female/male voice. ` +
              `Falling back to speechMedian * 0.85 = ${modThreshold.toFixed(2)} instead of the ` +
              `biased formula. Expect this cue to be unreliable.`
          );
        } else {
          modThreshold = speechModMedian * 0.75 + musicModMedian * 0.25;
        }

        console.log(
          `[PromoTagService] Modulation analysis: ${numMicro} micro-windows, ` +
            `${modulation.length} macro-windows | ` +
            `speech mod=${speechModMedian.toFixed(2)}, music mod=${musicModMedian.toFixed(2)}, ` +
            `biased threshold=${modThreshold.toFixed(2)}, ` +
            `fadeout at ${(fadeoutStart * MICRO_SEC + halfMacro * MICRO_SEC).toFixed(1)}s`
        );

        // Debug tail
        const debugStart = Math.floor(modulation.length * 0.5);
        const debugEnd = Math.min(fadeoutStart + 5, modulation.length);
        const debugSlice = modulation.slice(debugStart, debugEnd).map((mod, i) => {
          const idx = debugStart + i;
          const t = ((halfMacro + idx) * MICRO_SEC).toFixed(1);
          const isFadeout = idx >= fadeoutStart;
          const marker = isFadeout ? "╌" : (mod >= modThreshold ? "▓" : "░");
          return `${t}s:${mod.toFixed(1)}${marker}`;
        });
        console.log(`[PromoTagService] Tail modulation: ${debugSlice.join(" ")}`);

        // ── Step 5: find last speech-like macro-window before fadeout ────────
        //
        // WHY fadeoutStart - halfMacro: the sliding macro-window centered near
        // fadeoutStart straddles the boundary — its modulation is artificially
        // high because the window captures the energy crash. Backing off by
        // halfMacro ensures we only consider windows fully within the active
        // audio region.
        const safeEnd = Math.min(fadeoutStart - halfMacro, modulation.length) - 1;
        let lastSpeechIdx = -1;
        for (let i = Math.max(0, safeEnd); i >= 0; i--) {
          if (modulation[i] >= modThreshold) {
            lastSpeechIdx = i;
            break;
          }
        }
        if (lastSpeechIdx < 0) {
          console.warn("[PromoTagService] No windows with speech-like modulation");
          resolve(null);
          return;
        }

        // ── Step 6: Post-process — confirm sustained drop after speech ──────
        // A high-mod window only counts as speech if the region AFTER it has
        // mostly low modulation. This eliminates isolated music transients.
        //
        // WHY no `break` on gaps: the speech→music transition is gradual
        // because the 1.5 s macro-window smooths the boundary. Values in the
        // transition zone (e.g. 5.6, 5.2, 5.0) are below the speech threshold
        // but not dramatically so. Requiring consecutive low values would
        // reject the true speech end. Instead we count the total fraction of
        // low windows in a check range and require a majority.
        const CHECK_RANGE = 20;   // 20 × 50 ms = 1.0 s look-ahead
        const MIN_LOW_RATIO = 0.6; // 60% of check range must be below threshold
        let confirmedSpeechIdx = lastSpeechIdx;
        for (let i = lastSpeechIdx; i >= 0; i--) {
          if (modulation[i] < modThreshold) continue;
          // Count how many of the next CHECK_RANGE windows are below threshold
          let lowCount = 0;
          const checkEnd = Math.min(safeEnd + 1, i + 1 + CHECK_RANGE);
          const checkTotal = checkEnd - (i + 1);
          if (checkTotal < 4) continue; // not enough windows to judge
          for (let j = i + 1; j < checkEnd; j++) {
            if (modulation[j] < modThreshold) lowCount++;
          }
          if (lowCount / checkTotal >= MIN_LOW_RATIO) {
            confirmedSpeechIdx = i;
            break;
          }
        }

        // Convert to time (trailing edge of the macro-window)
        const centerMicro = halfMacro + confirmedSpeechIdx;
        const speechEnd = (centerMicro + halfMacro) * MICRO_SEC;

        // Guard: detection too close to end → not reliable
        if (duration - speechEnd < duration * 0.08) {
          console.warn(
            `[PromoTagService] Speech modulation detected too close to end ` +
              `(${speechEnd.toFixed(2)}s of ${duration.toFixed(2)}s) — using fallback`
          );
          resolve(null);
          return;
        }

        console.log(
          `[PromoTagService] Speech end (modulation + confirmation): ${speechEnd.toFixed(2)}s ` +
            `(${(duration - speechEnd).toFixed(1)}s before EOF)`
        );
        resolve(speechEnd);
      });
    });
  }

  /**
   * Measures the mean and peak volume (dBFS) of an entire audio file via FFmpeg's
   * `volumedetect` filter. Returns `null` if the filter didn't report a value
   * (silent file, unusual format) so callers can skip level matching rather
   * than applying a bogus gain.
   *
   * Why full-file (not the bandpass-limited pass used for speech detection):
   *   loudness matching should compare total perceived loudness between a promo
   *   mix (speech + bed) and a station tag (speech only), so both sides must
   *   be measured on the broadband signal. Using the speech-band filter would
   *   under-read the promo bed and over-correct the tag gain.
   */
  private async measureVolume(
    filePath: string
  ): Promise<{ meanDb: number; maxDb: number | null; nearClipRatio: number | null } | null> {
    return new Promise((resolve) => {
      let stderr = "";
      const cmd = ffmpeg(filePath)
        .audioFilters("volumedetect")
        .outputOptions(["-f", "null"])
        .output(process.platform === "win32" ? "NUL" : "/dev/null");

      cmd.on("stderr", (line: string) => {
        stderr += line + "\n";
      });

      cmd.on("error", (err: Error) => {
        console.warn(
          `[PromoTagService] volumedetect failed for ${filePath}: ${err.message}`
        );
        resolve(null);
      });

      cmd.on("end", () => {
        const match = stderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/);
        if (!match) {
          resolve(null);
          return;
        }
        const maxMatch = stderr.match(/max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/);
        // histogram_0db = samples within 1 dB of full scale. As a share of all
        // samples it separates "a few stray peaks" (normal: real approved mixes
        // measure ~0.003%) from "the tag is slammed against the ceiling".
        // WHY the LAST n_samples: volumedetect prints an initial "n_samples: 0".
        const hotMatch = stderr.match(/histogram_0db:\s*(\d+)/);
        const totals = [...stderr.matchAll(/n_samples:\s*(\d+)/g)].map((m) => Number(m[1]));
        const total = totals.length ? totals[totals.length - 1] : 0;
        const nearClipRatio = total > 0 ? (hotMatch ? Number(hotMatch[1]) : 0) / total : null;
        resolve({
          meanDb: Number(match[1]),
          maxDb: maxMatch ? Number(maxMatch[1]) : null,
          nearClipRatio,
        });
      });

      cmd.run();
    });
  }

  /**
   * Gets the duration of an audio file in seconds.
   *
   * WHY the bundled ffmpeg and not ffprobe: the mix cannot be built without
   * the tag's length, and ffprobe only exists on machines that have FFmpeg
   * installed separately. Without it, no promo could be tagged. See utils/audioDuration.ts.
   *
   * @param filePath - Audio file to measure
   * @returns Duration in seconds
   * @throws Error if the file cannot be measured (caller should handle)
   */
  private async getDuration(filePath: string): Promise<number> {
    try {
      return await getAudioDuration(filePath);
    } catch (err) {
      throw new Error(
        `[PromoTagService] Could not read the length of ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  /**
   * Mixes a tag file into a promo using a piecewise linear volume envelope.
   *
   * WHY volume envelope over sidechaincompress:
   *   - Exact dB control: we specify -14 dB, we get exactly -14 dB
   *   - Predictable fade curves: attack/release are smooth linear ramps
   *   - No dependency on the tag signal level to trigger ducking
   *   - Easier to reason about and test
   *
   * Filter graph:
   *   [0:a] → volume envelope (duck + fade) → [promo_ducked]
   *   [1:a] → gain adjustment → adelay to insertion point → [tag_delayed]
   *   [promo_ducked][tag_delayed] → amix (sum, not normalize) → [out]
   *
   * @param promoPath     - Processed promo file (input 0)
   * @param tagPath       - Pre-recorded tag file (input 1)
   * @param outputPath    - Where to write the mixed result
   * @param insertionTime - Seconds from start where the tag begins
   * @param config        - Mixing parameters
   * @param levelsOut     - Optional: filled with the measured promo/tag levels
   *                        so processTagMix can report them without re-measuring
   */
  private async mixTagIntoPromo(
    promoPath: string,
    tagPath: string,
    outputPath: string,
    insertionTime: number,
    config: PromoTagMixConfig,
    levelsOut?: MixLevels
  ): Promise<boolean> {
    return new Promise(async (resolve) => {
      // Get tag duration to know when to end the duck release
      let tagDuration: number;
      try {
        tagDuration = await this.getDuration(tagPath);
      } catch (err) {
        console.error("[PromoTagService] Cannot determine tag duration:", err);
        resolve(false);
        return;
      }

      const T = insertionTime;
      const attackSec = config.mixing.duckAttackMs / 1000;
      const releaseSec = config.mixing.duckReleaseMs / 1000;

      // ── Loudness match: tag → promo ───────────────────────────────────────
      // Many station tags are mastered hotter than the promo they're dropped
      // into, so the tag cuts through jarringly even at tagGainDb=0. We
      // measure mean_volume on both files and apply the delta before the
      // user's tagGainDb, so `tagGainDb=0` means "match the promo" and any
      // non-zero value is a deliberate offset from matched level.
      //
      // Clamped to ±18 dB to prevent a pathological reading (e.g. near-silent
      // tag file) from pushing the tag so loud it clips the final mix.
      // Falls back to 0 dB if either measurement fails — same behavior as
      // before the match was added.
      const [promoVolume, tagVolume] = await Promise.all([
        this.measureVolume(promoPath),
        this.measureVolume(tagPath),
      ]);
      const promoMeanDb = promoVolume?.meanDb ?? null;
      const tagMeanDb = tagVolume?.meanDb ?? null;
      if (levelsOut) {
        levelsOut.promoMeanDb = promoMeanDb;
        levelsOut.tagMeanDb = tagMeanDb;
      }
      let matchDb = 0;
      if (promoMeanDb !== null && tagMeanDb !== null) {
        matchDb = Math.max(-18, Math.min(18, promoMeanDb - tagMeanDb));
      }
      const effectiveTagGainDb = config.mixing.tagGainDb + matchDb;

      // Convert dB values to linear amplitude multipliers
      // Formula: linear = 10^(dB/20) — standard dBFS conversion
      const duckLinear = Math.pow(10, config.mixing.duckLevelDb / 20);
      const tagGainLinear = Math.pow(10, effectiveTagGainDb / 20);

      // Insertion delay in milliseconds for adelay filter
      const insertionMs = Math.round(T * 1000);

      // ── Piecewise linear volume expression ────────────────────────────────
      //
      // The duck ramp LEADS the tag by attackSec so the background is already
      // at duck level when the tag starts playing. Timeline:
      //
      //   Phase 1: t < duckStart                      → full level (1.0)
      //   Phase 2: duckStart ≤ t < T                  → ramp DOWN (1.0 → duckLinear)
      //   Phase 3: T ≤ t < T + tagDuration            → hold at duckLinear
      //   Phase 4: T + tagDur ≤ t < T + tagDur + rel  → ramp UP (duckLinear → 1.0)
      //   Phase 5: t ≥ T + tagDur + releaseSec        → full level (1.0)
      //
      // WHY lead instead of overlap: without the lead, the first 600ms of the
      // tag plays over full-volume background — causing an audible "jump" from
      // loud to quiet that sounds like a hard cut rather than a smooth duck.
      //
      // WHY eval=frame: evaluates every frame, necessary for time-varying expressions.
      // WHY nested if(): FFmpeg volume filter only supports if/between expressions,
      //   not piecewise functions — nested ternary is the idiomatic FFmpeg approach.
      const duckStart = Math.max(0, T - attackSec); // start ramp before the tag
      const dT1 = T;                                 // ramp ends exactly when tag begins
      const dT2 = T + tagDuration;
      const dT3 = T + tagDuration + releaseSec;

      // Handle edge case: if attackSec is 0, skip phase 2 to avoid division by zero
      let phase2: string;
      if (attackSec > 0) {
        // Linear ramp from 1.0 at duckStart down to duckLinear at dT1 (= T)
        phase2 = `1+(${duckLinear}-1)*(t-${duckStart})/${attackSec}`;
      } else {
        phase2 = `${duckLinear}`;
      }

      // Handle edge case: if releaseSec is 0, skip phase 4
      let phase4: string;
      if (releaseSec > 0) {
        phase4 = `${duckLinear}+(${1 - duckLinear})*(t-${dT2})/${releaseSec}`;
      } else {
        phase4 = `1`;
      }

      const volExpr = [
        `if(lt(t,${duckStart}),`,  // Phase 1: before duck → full level
        `1,`,
        `if(lt(t,${dT1}),`,       // Phase 2: ramp down (duckStart → T)
        `${phase2},`,
        `if(lt(t,${dT2}),`,       // Phase 3: hold at duck level (tag playing)
        `${duckLinear},`,
        `if(lt(t,${dT3}),`,       // Phase 4: ramp up (tag ends → release done)
        `${phase4},`,
        `1))))`,                   // Phase 5: back to full level
      ].join("");

      // ── FFmpeg filter graph ────────────────────────────────────────────────
      //
      // [0:a] = promo audio (input -i promoPath)
      // [1:a] = tag audio  (input -i tagPath)
      //
      // Step 1: Apply volume envelope to promo → [promo_ducked]
      // Step 2: Apply tag gain, delay tag to insertion point → [tag_delayed]
      // Step 3: Mix both streams together → [out]
      //
      // WHY normalize=0 on amix: we want both streams at their natural levels —
      //   normalization would reduce the tag level by 50% (6dB) since there are
      //   2 inputs, which is not what we want.
      // WHY duration=longest: the promo continues after the tag ends (if promo is longer),
      //   and we always want the full promo to be included in the output.
      const filterGraph = [
        `[0:a]volume=volume='${volExpr}':eval=frame[promo_ducked]`,
        `[1:a]volume=${tagGainLinear}[tag_gain]`,
        `[tag_gain]adelay=${insertionMs}|${insertionMs}[tag_delayed]`,
        `[promo_ducked][tag_delayed]amix=inputs=2:duration=longest:normalize=0[out]`,
      ].join(";");

      // WHY -map_metadata -1: the manual-cue flow runs this mix on a holding
      // file that already has BWF BEXT / CART / LIST-INFO chunks from initial
      // processing. Without explicit stripping, FFmpeg's default -map_metadata 0
      // carries LIST-INFO (INAM/IART/…) into the output. A subsequent metadata
      // re-injection then APPENDS a second LIST-INFO, and WAV readers (and
      // broadcast automation) pick up the first chunk they find — the stale one.
      // Forcing -map_metadata -1 guarantees the mix output is chunk-clean so
      // whoever re-injects metadata next writes the single authoritative copy.
      const command = ffmpeg(promoPath)
        .input(tagPath)
        .outputOptions([
          "-filter_complex", filterGraph,
          "-map", "[out]",
          "-map_metadata", "-1",
        ])
        .audioCodec("pcm_s16le") // Always output WAV PCM — promo goes through WAV pipeline
        .audioChannels(2)
        .output(outputPath);

      command.on("error", (err: Error, _stdout: string, stderr: string) => {
        console.error("[PromoTagService] FFmpeg mix error:", err.message);
        if (stderr) {
          console.error("[PromoTagService] FFmpeg stderr:", stderr);
        }
        resolve(false);
      });

      command.on("end", () => {
        console.log(
          `[PromoTagService] Mix complete: inserted tag at ${T.toFixed(2)}s, ` +
            `duck ${config.mixing.duckLevelDb}dB, ` +
            `attack ${config.mixing.duckAttackMs}ms, release ${config.mixing.duckReleaseMs}ms, ` +
            `promo ${promoMeanDb ?? "?"}dB / tag ${tagMeanDb ?? "?"}dB → match ${matchDb.toFixed(1)}dB, ` +
            `effective tag gain ${effectiveTagGainDb.toFixed(1)}dB`
        );
        resolve(true);
      });

      command.run();
    });
  }

  /**
   * Removes a temp file if it exists. Used for cleanup on error paths.
   */
  private cleanupTemp(tempPath: string): void {
    try {
      if (fs.existsSync(tempPath)) {
        fs.unlinkSync(tempPath);
      }
    } catch {
      // Best-effort cleanup — temp files will be cleaned by OS eventually
    }
  }
}
