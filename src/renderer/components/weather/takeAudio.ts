/**
 * Pure PCM helpers for the weather take recorder/editor.
 *
 * WHY raw Float32 PCM instead of MediaRecorder blobs: Chromium's
 * decodeAudioData cannot decode webm/pcm — the very format its own
 * MediaRecorder prefers to write (crbug 673782 family). The recorder now
 * captures samples directly via an AudioWorklet, so the take is ALWAYS a
 * plain sample buffer: nothing to decode, nothing container-dependent, and
 * the capture is genuinely lossless.
 *
 * Everything here is pure math on Float32Arrays — no Web Audio objects — so
 * it runs (and is tested) under vitest.
 */

/** Structural stand-in for AudioBuffer — only what the editor needs. */
export interface PcmBufferLike {
  numberOfChannels: number;
  /** Frames per channel. */
  length: number;
  sampleRate: number;
  /** Seconds. */
  duration: number;
  getChannelData(channel: number): Float32Array;
}

/** Build a PcmBufferLike from per-channel sample arrays. */
export const makePcmBuffer = (channels: Float32Array[], sampleRate: number): PcmBufferLike => {
  const chans = channels.length > 0 ? channels : [new Float32Array(0)];
  const length = chans[0].length;
  return {
    numberOfChannels: chans.length,
    length,
    sampleRate,
    duration: length / sampleRate,
    getChannelData: (ch) => chans[ch],
  };
};

/**
 * Concatenate AudioWorklet capture quanta (each ~128 frames per channel)
 * into one contiguous buffer. Channel count is taken from the first quantum;
 * later quanta missing a channel contribute silence for it.
 */
export const quantaToBuffer = (quanta: Float32Array[][], sampleRate: number): PcmBufferLike => {
  if (quanta.length === 0) return makePcmBuffer([], sampleRate);
  const numCh = quanta[0].length;
  const total = quanta.reduce((sum, q) => sum + (q[0]?.length ?? 0), 0);
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numCh; ch++) channels.push(new Float32Array(total));
  let offset = 0;
  for (const q of quanta) {
    const frames = q[0]?.length ?? 0;
    for (let ch = 0; ch < numCh; ch++) {
      if (q[ch]) channels[ch].set(q[ch], offset);
    }
    offset += frames;
  }
  return makePcmBuffer(channels, sampleRate);
};

/** Encode 16-bit PCM WAV (interleaved), clamping to [-1, 1]. */
export const encodeWavPcm16 = (buffer: PcmBufferLike): Blob => {
  const numCh = buffer.numberOfChannels;
  const frames = buffer.length;
  const dataSize = frames * numCh * 2;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);

  const writeAscii = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);                                  // PCM fmt chunk size
  view.setUint16(20, 1, true);                                   // PCM
  view.setUint16(22, numCh, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * numCh * 2, true);       // byte rate
  view.setUint16(32, numCh * 2, true);                           // block align
  view.setUint16(34, 16, true);                                  // bits/sample
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numCh; ch++) channels.push(buffer.getChannelData(ch));
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      const s = Math.max(-1, Math.min(1, channels[ch][i]));
      view.setInt16(offset, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
      offset += 2;
    }
  }
  return new Blob([out], { type: "audio/wav" });
};

/** Seam smoothing length. WHY: an abrupt splice is a waveform discontinuity
 *  that pops on air; a few ms of linear fade at the joint is inaudible. */
const SEAM_FADE_SEC = 0.005;

/**
 * Copy `buffer` with `gainDb` applied to the [startSec, endSec) range.
 * Gain ramps in over the first ~5 ms of the range and back out over the
 * last ~5 ms, so the boundaries never step-change (no click). Length is
 * unchanged; the source is not mutated (undo keeps the original).
 */
export const applyGainPcm = (
  buffer: PcmBufferLike,
  startSec: number,
  endSec: number,
  gainDb: number
): PcmBufferLike => {
  const sr = buffer.sampleRate;
  const start = Math.min(buffer.length, Math.max(0, Math.floor(startSec * sr)));
  const end = Math.min(buffer.length, Math.max(start, Math.ceil(endSec * sr)));
  const gain = Math.pow(10, gainDb / 20);
  const rampFrames = Math.min(Math.floor(SEAM_FADE_SEC * sr), Math.floor((end - start) / 2));

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const dst = new Float32Array(buffer.getChannelData(ch)); // copy
    for (let i = start; i < end; i++) {
      let g = gain;
      if (i < start + rampFrames) {
        const t = (i - start) / rampFrames;          // 0 → 1 into the range
        g = 1 + (gain - 1) * t;
      } else if (i >= end - rampFrames) {
        const t = (end - i) / rampFrames;            // 1 → 0 out of the range
        g = 1 + (gain - 1) * t;
      }
      dst[i] *= g;
    }
    channels.push(dst);
  }
  return makePcmBuffer(channels, sr);
};

/** Copy `buffer` minus the [startSec, endSec) range, smoothing the seam. */
export const splicePcm = (buffer: PcmBufferLike, startSec: number, endSec: number): PcmBufferLike => {
  const sr = buffer.sampleRate;
  const cutStart = Math.min(buffer.length, Math.max(0, Math.floor(startSec * sr)));
  const cutEnd = Math.min(buffer.length, Math.max(cutStart, Math.ceil(endSec * sr)));
  const newLength = buffer.length - (cutEnd - cutStart);
  const fadeFrames = Math.floor(SEAM_FADE_SEC * sr);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const src = buffer.getChannelData(ch);
    const dst = new Float32Array(newLength);
    dst.set(src.subarray(0, cutStart), 0);
    dst.set(src.subarray(cutEnd), cutStart);
    // Linear fade to silence into the seam and back out of it.
    for (let i = 0; i < fadeFrames; i++) {
      const before = cutStart - fadeFrames + i;
      if (before >= 0 && before < newLength) dst[before] *= (fadeFrames - i) / fadeFrames;
      const after = cutStart + i;
      if (after < newLength) dst[after] *= i / fadeFrames;
    }
    channels.push(dst);
  }
  return makePcmBuffer(channels, sr);
};
