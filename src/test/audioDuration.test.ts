/**
 * Audio durations must come from the ffmpeg bundled with Airchain, never from
 * an ffprobe that happens to be installed on the machine.
 *
 * WHY this file empties PATH: the development PC has FFmpeg installed, so code
 * that quietly depended on a system ffprobe passed every test here and then
 * failed on a machine without ffprobe, where tag mixing gave up with "Cannot find
 * ffprobe". With PATH emptied these tests see what a clean machine sees.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "airchain-duration-"));

// PromoTagService only needs app.getPath("temp") for its scratch output.
vi.mock("electron", () => ({
  app: { getPath: () => workDir, isPackaged: false, getAppPath: () => process.cwd() },
}));

import { ffmpegBinaryPath } from "../main/utils/ffmpegBinary";
import { getAudioDuration, parseFfmpegDuration } from "../main/utils/audioDuration";
import { ProcessingPipeline } from "../main/engine/processing";
import { PromoTagService } from "../main/services/promoTagService";
import type { PromoTagMixConfig } from "../shared/types";

const hasFfmpeg = Boolean(ffmpegBinaryPath && fs.existsSync(ffmpegBinaryPath));

/** Writes a stereo sine WAV of the given length with the bundled ffmpeg. */
const makeTone = (file: string, seconds: number): void => {
  const result = spawnSync(ffmpegBinaryPath!, [
    "-y",
    "-f", "lavfi",
    "-i", `sine=frequency=440:duration=${seconds}:sample_rate=44100`,
    "-ac", "2",
    "-c:a", "pcm_s16le",
    file,
  ]);
  if (result.status !== 0) throw new Error(`ffmpeg failed creating ${file}`);
};

describe("parseFfmpegDuration", () => {
  it("reads hours, minutes and fractional seconds", () => {
    const output = "Input #0, wav, from 'a.wav':\n  Duration: 01:02:03.45, bitrate: 1411 kb/s\n";
    expect(parseFfmpegDuration(output)).toBeCloseTo(3723.45, 2);
  });

  it("reads a short clip", () => {
    expect(parseFfmpegDuration("  Duration: 00:00:29.98, start: 0.000000")).toBeCloseTo(29.98, 2);
  });

  it("returns null when ffmpeg could not tell, or said nothing", () => {
    expect(parseFfmpegDuration("  Duration: N/A, bitrate: N/A")).toBeNull();
    expect(parseFfmpegDuration("a.wav: No such file or directory")).toBeNull();
    expect(parseFfmpegDuration("")).toBeNull();
  });
});

describe.skipIf(!hasFfmpeg)("durations on a machine with no ffprobe installed", () => {
  const savedPath = process.env.PATH;
  const savedProbe = process.env.FFPROBE_PATH;
  const tone = path.join(workDir, "tone.wav");
  const tag = path.join(workDir, "tag.wav");

  beforeAll(() => {
    makeTone(tone, 3);
    makeTone(tag, 2);
    // From here on nothing installed on this machine can be found by name.
    process.env.PATH = "";
    delete process.env.FFPROBE_PATH;
  });

  afterAll(() => {
    process.env.PATH = savedPath;
    if (savedProbe !== undefined) process.env.FFPROBE_PATH = savedProbe;
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  it("measures a file with the bundled ffmpeg", async () => {
    expect(await getAudioDuration(tone)).toBeCloseTo(3, 1);
  });

  it("says which file could not be opened", async () => {
    const missing = path.join(workDir, "not-there.wav");
    await expect(getAudioDuration(missing)).rejects.toThrow(/not-there\.wav/);
  });

  it("rejects clearly when there is no ffmpeg to run", async () => {
    await expect(getAudioDuration(tone, null)).rejects.toThrow(/ffmpeg is not available/);
    await expect(getAudioDuration(tone, path.join(workDir, "no-ffmpeg.exe"))).rejects.toThrow();
  });

  it("the processing pipeline reports a real duration", async () => {
    expect(await new ProcessingPipeline().getDuration(tone)).toBeCloseTo(3, 1);
  });

  it("a tag is mixed into a promo", async () => {
    const promo = path.join(workDir, "promo.wav");
    // The bundled ffmpeg is run by its full path, so it works with PATH emptied.
    makeTone(promo, 10);
    const config = {
      enabled: true,
      tagFile: tag,
      detection: { method: "fixed", manualCueSec: 6, insertionDelaySec: 0 },
      mixing: { duckLevelDb: -14, duckAttackMs: 300, duckReleaseMs: 300, tagGainDb: 0 },
    } as unknown as PromoTagMixConfig;

    const report = await new PromoTagService().processTagMix(promo, config);

    expect(report.mixed).toBe(true);
    expect(report.tagDurationSec).toBeCloseTo(2, 1);
    expect(report.promoDurationSec).toBeCloseTo(10, 1);
    expect(report.outputDurationSec).toBeCloseTo(10, 1);
  }, 30_000);
});
