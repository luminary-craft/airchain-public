/**
 * Length of an audio file, read with the ffmpeg that ships inside Airchain.
 *
 * WHY not ffprobe: ffmpeg-static bundles ffmpeg and nothing else. fluent-ffmpeg's
 * `ffprobe()` goes looking for a separate ffprobe program on the machine
 * (FFPROBE_PATH, then PATH, then beside ffmpeg). On a PC that happens to have
 * FFmpeg installed this works by accident. On a clean machine every call fails
 * with "Cannot find ffprobe": tag mixing gives up because it cannot learn how
 * long the tag is, and every job's duration is recorded as 0.
 *
 * ffmpeg itself prints the duration when it opens a file, so the bundled
 * binary is all that is needed and nothing has to be installed on the machine.
 */
import { execFile } from "child_process";
import { ffmpegBinaryPath } from "./ffmpegBinary";

/** How long to wait for ffmpeg to open a file. Network shares can be slow. */
const PROBE_TIMEOUT_MS = 30_000;

/** Matches the "Duration: 00:00:29.98" line ffmpeg prints for an input. */
const DURATION_PATTERN = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/;

/**
 * Pulls the duration, in seconds, out of what ffmpeg printed about a file.
 *
 * WHY exported: the parsing can be tested without running ffmpeg.
 *
 * @param output - ffmpeg's diagnostic output (stderr)
 * @returns Seconds, or null when no duration was reported. ffmpeg prints
 *   "Duration: N/A" for a stream whose length it cannot know; that is null too.
 */
export function parseFfmpegDuration(output: string): number | null {
  const match = DURATION_PATTERN.exec(output ?? "");
  if (!match) return null;
  const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  return Number.isFinite(seconds) ? seconds : null;
}

/** The last non-empty line ffmpeg printed, which is where it states the error. */
const lastLine = (text: string): string =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .pop() ?? "";

/**
 * Reads the duration of an audio file in seconds.
 *
 * Precision is one hundredth of a second, which is what ffmpeg prints. Callers
 * use it to place a tag and to report lengths, where that is ample.
 *
 * @param filePath     - Audio file to measure (local or network path)
 * @param ffmpegBinary - ffmpeg to run; defaults to the one bundled with the app
 * @returns Duration in seconds (0 for an empty file)
 * @throws Error when ffmpeg is unavailable, the file cannot be opened, or
 *   ffmpeg reports no duration. The message says which.
 */
export function getAudioDuration(
  filePath: string,
  ffmpegBinary: string | null = ffmpegBinaryPath
): Promise<number> {
  return new Promise((resolve, reject) => {
    if (!filePath) {
      reject(new Error("No file given to measure"));
      return;
    }
    if (!ffmpegBinary) {
      reject(new Error("The bundled ffmpeg is not available"));
      return;
    }

    // Asking ffmpeg to open a file with no output makes it describe the file
    // and then stop with "At least one output file must be specified". That
    // non-zero exit is expected, so success is judged by what it printed, not
    // by the exit code.
    execFile(
      ffmpegBinary,
      ["-hide_banner", "-nostdin", "-i", filePath],
      { windowsHide: true, timeout: PROBE_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
      (error, _stdout, stderr) => {
        const output = String(stderr ?? "");
        const duration = parseFfmpegDuration(output);
        if (duration !== null) {
          resolve(duration);
          return;
        }
        // No duration: say why. ffmpeg's own last line names the problem
        // ("No such file or directory", "Invalid data found..."); when ffmpeg
        // never ran or was stopped by the timeout, the spawn error does.
        const reason = lastLine(output) || error?.message || "ffmpeg reported no duration";
        reject(new Error(`${filePath}: ${reason}`));
      }
    );
  });
}
