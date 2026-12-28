/**
 * asar-aware resolution of the bundled ffmpeg executable.
 *
 * ffmpeg-static reports path.join(__dirname, "ffmpeg.exe"). In a packaged build
 * that __dirname is inside app.asar, and executables cannot be spawned from
 * inside an asar archive — the OS reports ENOENT even though the file "exists"
 * to Node's fs layer.
 *
 * electron-builder unpacks the binary for exactly this reason (see asarUnpack in
 * electron-builder.yml); the real file lives beside the archive in
 * app.asar.unpacked/. All this module does is point at the copy that is really
 * on disk. See src/test/ffmpegBinary.test.ts for the outage that motivated it.
 */
import fs from "node:fs";
import ffmpegStaticPath from "ffmpeg-static";

/**
 * Rewrite an in-asar path to its unpacked twin.
 *
 * Matches `app.asar` only as a whole path segment (followed by / or \), so a
 * directory named `app.asarbackup` is left alone and an already-unpacked path
 * is not turned into `app.asar.unpacked.unpacked`.
 *
 * @param binaryPath - Path as reported by ffmpeg-static, or null when the
 *   platform/arch has no prebuilt binary.
 * @returns The unpacked path when the input pointed inside an asar; otherwise
 *   the input unchanged (dev runs have no asar and need no rewrite).
 */
export function toUnpackedPath(binaryPath: string | null): string | null {
  if (!binaryPath) return null;
  // Only the FIRST segment is rewritten: that is the archive actually being
  // escaped. Replacing every occurrence would mangle paths that legitimately
  // contain "app.asar" further down.
  return binaryPath.replace(/app\.asar(?=[\\/])/, "app.asar.unpacked");
}

/**
 * The ffmpeg binary to hand to fluent-ffmpeg / spawn.
 *
 * Resolved once at module load. Returns null when ffmpeg-static has no binary
 * for this platform — callers already handle that case.
 */
export const ffmpegBinaryPath: string | null = toUnpackedPath(ffmpegStaticPath as string | null);

/**
 * Log loudly at startup if the binary is missing.
 *
 * WHY: when this broke, the only signal was one ENOENT per failed job, buried
 * in the log. Nothing surfaced "audio processing cannot work at all", so a
 * fully-stalled pipeline looked like a quiet week. A single explicit line at
 * boot makes the difference between a three-day outage and a five-minute one.
 */
export function verifyFfmpegBinary(): boolean {
  if (!ffmpegBinaryPath) {
    console.error(
      "[ffmpeg] No ffmpeg-static binary for this platform/arch — audio processing WILL fail."
    );
    return false;
  }
  if (!fs.existsSync(ffmpegBinaryPath)) {
    console.error(
      `[ffmpeg] ffmpeg binary not found at ${ffmpegBinaryPath} — audio processing WILL fail. ` +
        "In a packaged build this usually means asarUnpack no longer covers ffmpeg-static."
    );
    return false;
  }
  console.log(`[ffmpeg] Using ffmpeg binary: ${ffmpegBinaryPath}`);
  return true;
}
