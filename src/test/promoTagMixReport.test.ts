/**
 * End-to-end test of PromoTagService.processTagMix against real FFmpeg.
 *
 * WHY real audio: the automated review is only as good as the measurements it
 * is handed. These tests generate a promo and a tag with FFmpeg, run the real
 * mix, and check the report describes what actually happened: a tag inside the
 * promo, a tag that runs past its end (normal), a cue beyond
 * the end of the promo, and a tag file that is missing.
 *
 * Skips when the bundled FFmpeg is not available. It does not need ffprobe:
 * durations are read with ffmpeg itself (see utils/audioDuration.ts).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "airchain-tagmix-"));

// PromoTagService only needs app.getPath("temp") for its scratch output.
vi.mock("electron", () => ({
  app: { getPath: () => workDir, isPackaged: false, getAppPath: () => process.cwd() },
}));

import { ffmpegBinaryPath } from "../main/utils/ffmpegBinary";
import { PromoTagService } from "../main/services/promoTagService";
import { reviewTagMix } from "../main/services/promoMixReview";
import type { PromoTagMixConfig } from "../shared/types";

const hasFfmpeg = Boolean(ffmpegBinaryPath && fs.existsSync(ffmpegBinaryPath));
const describeAudio = hasFfmpeg ? describe : describe.skip;

/** Writes a stereo sine WAV of the given length. */
const makeTone = (file: string, seconds: number, freq: number, volumeDb: number): void => {
  const result = spawnSync(ffmpegBinaryPath!, [
    "-y",
    "-f", "lavfi",
    "-i", `sine=frequency=${freq}:duration=${seconds}:sample_rate=44100`,
    "-af", `volume=${volumeDb}dB`,
    "-ac", "2",
    "-c:a", "pcm_s16le",
    file,
  ]);
  if (result.status !== 0) throw new Error(`ffmpeg failed creating ${file}`);
};

/** A fixed-cue config: no speech detection, so the test is deterministic. */
const fixedCue = (tagFile: string, cueSec: number): PromoTagMixConfig =>
  ({
    enabled: true,
    tagFile,
    detection: { method: "fixed", manualCueSec: cueSec, insertionDelaySec: 0 },
    mixing: { duckLevelDb: -14, duckAttackMs: 300, duckReleaseMs: 300, tagGainDb: 0 },
  }) as unknown as PromoTagMixConfig;

describeAudio("PromoTagService.processTagMix report", () => {
  const tag = path.join(workDir, "tag.wav");
  /** Fresh 10 s promo per test, because the mix replaces it in place. */
  const freshPromo = (name: string): string => {
    const file = path.join(workDir, name);
    makeTone(file, 10, 440, -20);
    return file;
  };

  beforeAll(() => makeTone(tag, 2, 880, -18));
  afterAll(() => fs.rmSync(workDir, { recursive: true, force: true }));

  it("reports a clean mix that passes review", async () => {
    const promo = freshPromo("clean.wav");

    const report = await new PromoTagService().processTagMix(promo, fixedCue(tag, 5));

    expect(report.mixed).toBe(true);
    expect(report.cueSource).toBe("fixed");
    expect(report.insertionSec).toBe(5);
    expect(report.promoDurationSec).toBeCloseTo(10, 1);
    expect(report.tagDurationSec).toBeCloseTo(2, 1);
    // The tag ends at 7 s, well inside the promo: length must not change.
    expect(report.outputDurationSec).toBeCloseTo(10, 1);
    expect(report.promoMeanDb).toBeLessThan(0);
    expect(report.outputMaxDb).toBeLessThan(0);
    expect(report.outputNearClipRatio).toBe(0);
    expect(reviewTagMix(report).verdict).toBe("pass");
  }, 30000);

  it("measures a tag that runs past the end, which review accepts", async () => {
    const promo = freshPromo("overrun.wav");

    // Cue at 9 s with a 2 s tag: the mix is a second longer than the promo.
    const report = await new PromoTagService().processTagMix(promo, fixedCue(tag, 9));

    expect(report.mixed).toBe(true);
    expect(report.outputDurationSec).toBeCloseTo(11, 1);
    const review = reviewTagMix(report);
    expect(review.checks.find((c) => c.id === "mix_length")?.status).toBe("pass");
    expect(review.verdict).toBe("pass");
  }, 30000);

  it("review flags a cue that lies beyond the end of the promo", async () => {
    const promo = freshPromo("latecue.wav");

    // A fixed 25 s cue on a 10 s promo: the wrong cue for this file.
    const report = await new PromoTagService().processTagMix(promo, fixedCue(tag, 25));

    const review = reviewTagMix(report);
    expect(review.verdict).toBe("flag");
    expect(review.checks.find((c) => c.id === "mix_length")?.status).toBe("fail");
  }, 30000);

  it("reports a missing tag file and leaves the promo untouched", async () => {
    const promo = freshPromo("notag.wav");
    const before = fs.readFileSync(promo);

    const report = await new PromoTagService().processTagMix(
      promo,
      fixedCue(path.join(workDir, "does-not-exist.wav"), 5)
    );

    expect(report.mixed).toBe(false);
    expect(report.failureReason).toMatch(/Tag file not found/);
    expect(fs.readFileSync(promo).equals(before)).toBe(true);
    expect(reviewTagMix(report).verdict).toBe("flag");
  });
});
