/**
 * Pure PCM take helpers — the testable core of the recorder's capture/edit
 * path. WHY these are pure and separately tested: the original TakeEditor
 * decoded MediaRecorder blobs with decodeAudioData, which Chromium cannot do
 * for webm/pcm (its own MediaRecorder output!) — an untestable-under-vitest
 * failure that reached the user. Raw sample math has no such excuse.
 */
import { describe, it, expect } from "vitest";
import {
  makePcmBuffer,
  quantaToBuffer,
  encodeWavPcm16,
  splicePcm,
  applyGainPcm,
} from "../renderer/components/weather/takeAudio";

const floats = (...vals: number[]) => new Float32Array(vals);

describe("quantaToBuffer", () => {
  it("concatenates worklet quanta in order (mono)", () => {
    const buf = quantaToBuffer(
      [[floats(0.1, 0.2)], [floats(0.3)], [floats(0.4, 0.5)]],
      48000
    );
    expect(buf.numberOfChannels).toBe(1);
    expect(buf.length).toBe(5);
    expect(buf.sampleRate).toBe(48000);
    expect(Array.from(buf.getChannelData(0))).toEqual([0.1, 0.2, 0.3, 0.4, 0.5].map((v) => Math.fround(v)));
  });

  it("keeps stereo channels separate and aligned", () => {
    const buf = quantaToBuffer(
      [[floats(0.1, 0.2), floats(-0.1, -0.2)], [floats(0.3), floats(-0.3)]],
      44100
    );
    expect(buf.numberOfChannels).toBe(2);
    expect(Array.from(buf.getChannelData(1))).toEqual([-0.1, -0.2, -0.3].map((v) => Math.fround(v)));
  });

  it("returns an empty buffer for no quanta", () => {
    const buf = quantaToBuffer([], 48000);
    expect(buf.length).toBe(0);
    expect(buf.numberOfChannels).toBe(1);
  });
});

describe("encodeWavPcm16", () => {
  it("writes a valid RIFF/WAVE header and 16-bit samples", async () => {
    const buf = makePcmBuffer([floats(0, 0.5, -0.5, 1)], 8000);
    const blob = encodeWavPcm16(buf);
    expect(blob.type).toBe("audio/wav");
    const view = new DataView(await blob.arrayBuffer());
    const ascii = (off: number, len: number) =>
      Array.from({ length: len }, (_, i) => String.fromCharCode(view.getUint8(off + i))).join("");
    expect(ascii(0, 4)).toBe("RIFF");
    expect(ascii(8, 4)).toBe("WAVE");
    expect(view.getUint16(20, true)).toBe(1);      // PCM
    expect(view.getUint16(22, true)).toBe(1);      // mono
    expect(view.getUint32(24, true)).toBe(8000);   // sample rate
    expect(view.getUint16(34, true)).toBe(16);     // bit depth
    expect(view.getUint32(40, true)).toBe(4 * 2);  // data bytes = frames × 2
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(Math.round(0.5 * 0x7fff));
    expect(view.getInt16(50, true)).toBe(0x7fff);  // full scale
  });

  it("clamps out-of-range samples instead of wrapping", async () => {
    const buf = makePcmBuffer([floats(2, -2)], 8000);
    const view = new DataView(await encodeWavPcm16(buf).arrayBuffer());
    expect(view.getInt16(44, true)).toBe(0x7fff);
    expect(view.getInt16(46, true)).toBe(-0x8000);
  });

  it("interleaves stereo frames", async () => {
    const buf = makePcmBuffer([floats(1, 1), floats(-1, -1)], 8000);
    const view = new DataView(await encodeWavPcm16(buf).arrayBuffer());
    expect(view.getInt16(44, true)).toBe(0x7fff);   // L0
    expect(view.getInt16(46, true)).toBe(-0x8000);  // R0
    expect(view.getInt16(48, true)).toBe(0x7fff);   // L1
  });
});

describe("splicePcm", () => {
  // sampleRate 1000 → the 5 ms seam fade is exactly 5 frames, easy to assert.
  const sr = 1000;

  it("removes the [start, end) range", () => {
    const src = makePcmBuffer([new Float32Array(100).fill(0.5)], sr);
    const out = splicePcm(src, 0.02, 0.05); // cut 30 frames
    expect(out.length).toBe(70);
    expect(out.sampleRate).toBe(sr);
  });

  it("applies a linear fade into and out of the seam (no discontinuity pop)", () => {
    const src = makePcmBuffer([new Float32Array(100).fill(1)], sr);
    const out = splicePcm(src, 0.05, 0.06); // seam lands at frame 50
    const ch = out.getChannelData(0);
    // Fade out approaching the seam…
    expect(ch[44]).toBeCloseTo(1, 5);        // untouched before the fade
    expect(ch[49]).toBeLessThan(0.25);       // nearly silent at the seam
    // …and fade back in after it.
    expect(ch[50]).toBeLessThan(0.25);
    expect(ch[55]).toBeCloseTo(1, 5);        // recovered after the fade
  });

  it("clamps ranges to the buffer bounds", () => {
    const src = makePcmBuffer([new Float32Array(50).fill(0.3)], sr);
    const out = splicePcm(src, -1, 0.01); // clamp start to 0, cut 10 frames
    expect(out.length).toBe(40);
    const out2 = splicePcm(src, 0.04, 99); // cut from 40 to end
    expect(out2.length).toBe(40);
  });
});

describe("applyGainPcm", () => {
  // sampleRate 1000 → the 5 ms edge ramp is exactly 5 frames.
  const sr = 1000;

  it("applies the dB factor inside the range and leaves the rest untouched", () => {
    const src = makePcmBuffer([new Float32Array(100).fill(0.5)], sr);
    const out = applyGainPcm(src, 0.02, 0.08, 6); // +6 dB ≈ ×1.9953
    const ch = out.getChannelData(0);
    expect(out.length).toBe(100);          // gain never changes length
    expect(ch[10]).toBeCloseTo(0.5, 5);    // before the range
    expect(ch[50]).toBeCloseTo(0.5 * Math.pow(10, 6 / 20), 4); // mid-range
    expect(ch[90]).toBeCloseTo(0.5, 5);    // after the range
  });

  it("attenuates with negative dB", () => {
    const src = makePcmBuffer([new Float32Array(100).fill(0.8)], sr);
    const out = applyGainPcm(src, 0, 0.1, -12); // whole buffer, −12 dB ≈ ×0.2512
    expect(out.getChannelData(0)[50]).toBeCloseTo(0.8 * Math.pow(10, -12 / 20), 4);
  });

  it("ramps gain in at the start edge and out at the end edge (no boundary click)", () => {
    const src = makePcmBuffer([new Float32Array(100).fill(1)], sr);
    const out = applyGainPcm(src, 0.02, 0.08, 6);
    const g = Math.pow(10, 6 / 20);
    const ch = out.getChannelData(0);
    // Ramp starts at unity on the first frame and reaches full gain 5 in.
    expect(ch[20]).toBeCloseTo(1, 3);
    expect(ch[25]).toBeCloseTo(g, 4);
    // Symmetric ramp back toward unity approaching the end boundary.
    expect(ch[74]).toBeCloseTo(g, 4);
    expect(ch[79]).toBeGreaterThan(1);
    expect(ch[79]).toBeLessThan(g * 0.7); // most of the way back down
    expect(ch[80]).toBeCloseTo(1, 5);
  });

  it("does not mutate the source buffer", () => {
    const src = makePcmBuffer([new Float32Array(50).fill(0.4)], sr);
    applyGainPcm(src, 0, 0.05, 12);
    expect(src.getChannelData(0)[25]).toBeCloseTo(0.4, 5);
  });
});
