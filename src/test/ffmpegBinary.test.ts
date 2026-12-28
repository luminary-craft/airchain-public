/**
 * Tests for asar-aware ffmpeg binary resolution.
 *
 * WHY this exists — a three-day production outage (2026-08-04 → 08-07):
 * every job failed with
 *   spawn ...\resources\app.asar\node_modules\ffmpeg-static\ffmpeg.exe ENOENT
 *
 * ffmpeg-static computes its path as path.join(__dirname, "ffmpeg.exe"). Inside
 * a packaged app __dirname sits INSIDE app.asar, and an archive member cannot be
 * exec'd. electron-builder already unpacks the binary (asarUnpack in
 * electron-builder.yml) to app.asar.unpacked/ — the real 82 MB ffmpeg.exe was
 * on disk the whole time — but nothing rewrote the path to point at it.
 *
 * This only ever worked in dev, where there is no asar at all, so the packaged
 * app had never successfully processed audio. Jobs went 100% pass → 100% fail
 * the day the installed build took over from the dev run.
 */
import { describe, it, expect } from "vitest";
import { toUnpackedPath } from "../main/utils/ffmpegBinary";

const PACKED =
  "C:\\Users\\S\\AppData\\Local\\Programs\\Airchain\\resources\\app.asar\\node_modules\\ffmpeg-static\\ffmpeg.exe";
const UNPACKED =
  "C:\\Users\\S\\AppData\\Local\\Programs\\Airchain\\resources\\app.asar.unpacked\\node_modules\\ffmpeg-static\\ffmpeg.exe";

describe("toUnpackedPath", () => {
  it("redirects a path inside app.asar to app.asar.unpacked", () => {
    // The exact regression: this is the path that spawned ENOENT for three days.
    expect(toUnpackedPath(PACKED)).toBe(UNPACKED);
  });

  it("handles POSIX separators too", () => {
    expect(
      toUnpackedPath("/opt/Airchain/resources/app.asar/node_modules/ffmpeg-static/ffmpeg")
    ).toBe("/opt/Airchain/resources/app.asar.unpacked/node_modules/ffmpeg-static/ffmpeg");
  });

  it("leaves an already-unpacked path untouched", () => {
    // Guards against app.asar.unpacked -> app.asar.unpacked.unpacked.
    expect(toUnpackedPath(UNPACKED)).toBe(UNPACKED);
  });

  it("leaves a dev path untouched", () => {
    const dev = "C:\\Code\\My Projects\\airchain\\node_modules\\ffmpeg-static\\ffmpeg.exe";
    expect(toUnpackedPath(dev)).toBe(dev);
  });

  it("does not rewrite a directory merely named app.asarbackup", () => {
    // Only a real path segment counts — substring matching would corrupt this.
    const p = "C:\\stuff\\app.asarbackup\\node_modules\\ffmpeg-static\\ffmpeg.exe";
    expect(toUnpackedPath(p)).toBe(p);
  });

  it("passes null through", () => {
    // ffmpeg-static exports null on unsupported platform/arch combinations.
    expect(toUnpackedPath(null)).toBeNull();
  });

  it("rewrites only the asar segment, not a later lookalike", () => {
    const p = "C:\\app\\resources\\app.asar\\node_modules\\x\\app.asar\\bin.exe";
    expect(toUnpackedPath(p)).toBe(
      "C:\\app\\resources\\app.asar.unpacked\\node_modules\\x\\app.asar\\bin.exe"
    );
  });
});
