/**
 * Tests for parseWhisperSpeechEnd — turning whisper.cpp's JSON into "where the
 * host stops talking".
 *
 * Each case below reproduces something seen on real promos during the Nov 2026
 * trial. The sound-label cases matter most: before they were filtered, the end
 * of speech landed in the music tail on 7 of 50 promos, up to 9 s late.
 */
import { describe, it, expect } from "vitest";
import { parseWhisperSpeechEnd } from "../main/services/speechRecognizer";

/** A token as whisper.cpp writes it. dtw is seconds here, centiseconds in the file. */
const tok = (text: string, dtw: number | null, toMs = 0) => ({
  text,
  offsets: { from: 0, to: toMs },
  t_dtw: dtw === null ? -1 : Math.round(dtw * 100),
});

const json = (...segments: ReturnType<typeof tok>[][]) => ({
  transcription: segments.map((tokens) => ({ tokens })),
});

/** "...next time on Midday Point." — the usual shape of a promo's last line. */
const signOff = [
  tok("[_BEG_]", null),
  tok(" next", 20.9),
  tok(" time", 21.1),
  tok(" on", 21.3),
  tok(" Midday", 21.5),
  tok(" Point", 21.72),
  tok(".", 21.86),
  tok("[_TT_1093]", null),
];

describe("parseWhisperSpeechEnd", () => {
  it("returns the last spoken word's time, not the trailing punctuation's", () => {
    const result = parseWhisperSpeechEnd(json(signOff));
    expect(result?.speechEndSec).toBe(21.72);
    expect(result?.wordCount).toBe(5);
    expect(result?.lastWords).toBe("next time on Midday Point.");
  });

  it("ignores a bracketed sound label after the speech", () => {
    // Real: The Weekly Worldview promos end with "[BLANK_AUDIO]" at ~59.8 s.
    const label = [tok(" [", 59.78), tok("BL", 59.78), tok("ANK", 59.78), tok("_", 59.78), tok("AUD", 59.78), tok("IO", 59.78), tok("]", 59.78)];
    expect(parseWhisperSpeechEnd(json(signOff, label))?.speechEndSec).toBe(21.72);
  });

  it("ignores a parenthesised sound label after the speech", () => {
    // Real: Music To You promos end with "(upbeat music)" two seconds later.
    const label = [tok(" (", 23.0), tok("up", 23.2), tok("beat", 23.4), tok(" music", 23.62), tok(")", 23.62)];
    expect(parseWhisperSpeechEnd(json(signOff, label))?.speechEndSec).toBe(21.72);
  });

  it("ignores music-note tokens", () => {
    // Real: Adventures in Orbit promos end with "♪ ♪ ♪" over the theme.
    const notes = [tok(" ♪", 25.1), tok(" ♪", 26.4), tok(" ♪", 27.6)];
    expect(parseWhisperSpeechEnd(json(signOff, notes))?.speechEndSec).toBe(21.72);
  });

  it("keeps speech that follows a sound label", () => {
    // A label mid-promo must not hide the words after it.
    const label = [tok(" (", 5), tok("music", 5.2), tok(")", 5.2)];
    expect(parseWhisperSpeechEnd(json(label, signOff))?.speechEndSec).toBe(21.72);
  });

  it("falls back to the decoder's token end when DTW did not run", () => {
    const noDtw = [tok(" on", null, 21300), tok(" Midday", null, 21500), tok(" Point", null, 21900)];
    expect(parseWhisperSpeechEnd(json(noDtw))?.speechEndSec).toBe(21.9);
  });

  it("returns null when too little was recognised to trust", () => {
    expect(parseWhisperSpeechEnd(json([tok(" Thank", 28), tok(" you", 28.4), tok(".", 28.5)]))).toBeNull();
    expect(parseWhisperSpeechEnd(json([tok(" [", 1), tok("MUSIC", 1), tok("]", 1)]))).toBeNull();
  });

  it("returns null, without throwing, on malformed output", () => {
    for (const bad of [null, undefined, {}, { transcription: "x" }, { transcription: [{}] }, "text"]) {
      expect(parseWhisperSpeechEnd(bad)).toBeNull();
    }
  });
});
