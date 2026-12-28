/**
 * Tests for the automated review of a promo tag mix.
 *
 * reviewTagMix is a pure function: it takes the measurements from one mix plus
 * the profile's recent cue history and decides whether the mix is safe to
 * auto-approve ("pass") or needs a person to listen ("flag").
 *
 * Each failing case below is a way a bad promo could previously reach air on an
 * auto-approve profile with nobody looking at it.
 */
import { describe, it, expect } from "vitest";
import {
  reviewTagMix,
  failedCheckDetails,
  NO_TAG_REVIEW_HISTORY,
  type TagReviewHistory,
} from "../main/services/promoMixReview";
import type { TagMixReport, TagReviewCheckId } from "../shared/types";

/** A healthy 30 s promo: speech ends at 20 s, 5 s tag starts at 20.3 s. */
const good = (overrides: Partial<TagMixReport> = {}): TagMixReport => ({
  mixed: true,
  cueSource: "auto",
  engine: "whisper",
  speechEndSec: 20,
  secondOpinionSec: 20.2,
  insertionSec: 20.3,
  promoDurationSec: 30,
  tagDurationSec: 5,
  outputDurationSec: 30,
  promoMeanDb: -20,
  tagMeanDb: -18,
  outputMaxDb: -0.3,
  // Measured on a real approved mix: a few stray peaks near full scale.
  outputNearClipRatio: 0.00003,
  ...overrides,
});

/** A show whose promos are ~30 s with speech ending ~10 s before the end. */
const steadyHistory: TagReviewHistory = {
  cueBeforeEofSec: [10, 9.5, 10.5, 10, 9.8],
  promoDurationSec: [30, 30, 30.02, 30, 30],
};
const cueHistory = (cueBeforeEofSec: number[]): TagReviewHistory => ({
  cueBeforeEofSec,
  promoDurationSec: [],
});

const statusOf = (report: TagMixReport, id: TagReviewCheckId, history = steadyHistory) =>
  reviewTagMix(report, history).checks.find((c) => c.id === id)?.status;

describe("reviewTagMix", () => {
  it("passes a clean mix", () => {
    const review = reviewTagMix(good(), steadyHistory);
    expect(review.verdict).toBe("pass");
    expect(review.checks.every((c) => c.status !== "fail")).toBe(true);
    expect(failedCheckDetails(review)).toEqual([]);
  });

  it("flags a promo whose tag was never mixed in", () => {
    // The real-world case: tag file missing from the share.
    const review = reviewTagMix(
      good({ mixed: false, failureReason: "Tag file not found", outputDurationSec: null }),
      steadyHistory
    );
    expect(review.verdict).toBe("flag");
    expect(statusOf(review.report, "tag_mixed")).toBe("fail");
    expect(failedCheckDetails(review).join(" ")).toMatch(/Tag file not found/);
  });

  it("flags a cue that was a fallback guess rather than a detection", () => {
    const report = good({ cueSource: "fallback", speechEndSec: null, secondOpinionSec: null });
    expect(statusOf(report, "cue_detected")).toBe("fail");
    expect(reviewTagMix(report, steadyHistory).verdict).toBe("flag");
  });

  it("accepts fixed and manual cues as deliberate", () => {
    for (const cueSource of ["fixed", "manual"] as const) {
      const report = good({ cueSource, speechEndSec: null, secondOpinionSec: undefined });
      expect(statusOf(report, "cue_detected")).toBe("pass");
      expect(reviewTagMix(report, steadyHistory).verdict).toBe("pass");
    }
  });

  describe("mix length", () => {
    it("accepts a tag that runs past the end of the promo", () => {
      // NORMAL: a 14.5 s tag starting at 22 s of a 30 s promo
      // gives a 36.5 s file. Real approved mixes look exactly like this.
      const report = good({
        speechEndSec: 21, secondOpinionSec: 21, insertionSec: 22,
        tagDurationSec: 14.5, outputDurationSec: 36.5,
      });
      expect(statusOf(report, "mix_length", NO_TAG_REVIEW_HISTORY)).toBe("pass");
    });

    it("flags a mix whose length matches neither the promo nor the tag", () => {
      expect(statusOf(good({ outputDurationSec: 24 }), "mix_length")).toBe("fail");
      expect(statusOf(good({ outputDurationSec: 33 }), "mix_length")).toBe("fail");
    });

    it("allows a detected cue to start the tag just after the promo ends", () => {
      // Nightwatch, Nov 2026: the host speaks to the last second (24.56 of
      // 24.98 s), so last word + a 1 s gap lands 0.6 s after the promo ends.
      // That is the correct mix, and what operators did by hand; the check
      // used to flag every one of them.
      const report = good({
        cueSource: "auto", speechEndSec: 24.56, secondOpinionSec: undefined,
        insertionSec: 25.56, promoDurationSec: 24.98, tagDurationSec: 4.68, outputDurationSec: 30.21,
      });
      expect(statusOf(report, "mix_length", NO_TAG_REVIEW_HISTORY)).toBe("pass");
    });

    it("still flags a detected cue that leaves a long silence before the tag", () => {
      // More than the largest gap an operator can set: something is wrong.
      const report = good({
        cueSource: "auto", speechEndSec: 24.5, secondOpinionSec: undefined,
        insertionSec: 29, promoDurationSec: 24.98, tagDurationSec: 4.68, outputDurationSec: 33.68,
      });
      expect(statusOf(report, "mix_length", NO_TAG_REVIEW_HISTORY)).toBe("fail");
    });

    it("flags a stored cue that starts the tag after the promo has ended", () => {
      // A fixed 25 s cue applied to a promo that is only 20 s long.
      const report = good({
        cueSource: "fixed", speechEndSec: null, secondOpinionSec: undefined,
        insertionSec: 25, promoDurationSec: 20, outputDurationSec: 30,
      });
      expect(statusOf(report, "mix_length", NO_TAG_REVIEW_HISTORY)).toBe("fail");
    });
  });

  describe("promo length", () => {
    it("flags a promo that is not this show's usual length", () => {
      // The wrong cut: a 60 s promo for a show whose promos are always 30 s.
      // This is the main protection for fixed-cue profiles.
      const report = good({
        cueSource: "fixed", speechEndSec: null, secondOpinionSec: undefined,
        promoDurationSec: 60, outputDurationSec: 60,
      });
      expect(statusOf(report, "promo_length")).toBe("fail");
      expect(reviewTagMix(report, steadyHistory).verdict).toBe("flag");
    });

    it("tolerates rounding-level differences", () => {
      expect(statusOf(good({ promoDurationSec: 30.4, outputDurationSec: 30.4 }), "promo_length")).toBe("pass");
    });

    it("skips until there is enough history", () => {
      const thin: TagReviewHistory = { cueBeforeEofSec: [], promoDurationSec: [30, 30] };
      expect(statusOf(good({ promoDurationSec: 60 }), "promo_length", thin)).toBe("skipped");
    });
  });

  /**
   * Speech recognition is the only automatic method. The older signal-based
   * detector only stands in when recognition has no result, and it is known to
   * stop early over music: on the Music to You Weekend promo for 12 Dec 2026
   * it stopped at 17.25 s, on the breath before the closing line, and the tag
   * was mixed on top of "Consider that with John Smith on Music to You
   * Weekend." So a cue it places is never trusted without a person.
   */
  describe("a cue placed by the stand-in detector", () => {
    it("is held even when every other check passes", () => {
      // Nothing to cross-check against: recognition had no result.
      const review = reviewTagMix(
        good({ engine: "dsp", speechEndSec: 17.25, insertionSec: 18.25, secondOpinionSec: undefined }),
        steadyHistory
      );
      const cue = review.checks.find((c) => c.id === "cue_detected");
      expect(cue?.status).toBe("fail");
      expect(cue?.detail).toContain("17.3s");
      expect(review.verdict).toBe("flag");
    });

    it("also holds a cue from the retired Silero detector", () => {
      expect(statusOf(good({ engine: "silero" }), "cue_detected")).toBe("fail");
    });

    it("passes a cue from speech recognition", () => {
      expect(statusOf(good({ engine: "whisper" }), "cue_detected")).toBe("pass");
    });

    it("does not apply to stored cues, which have no detector", () => {
      expect(statusOf(good({ cueSource: "fixed", engine: undefined, speechEndSec: null }), "cue_detected")).toBe("pass");
    });
  });

  describe("second detector", () => {
    it("flags speech the other detector hears after the tag starts", () => {
      // Primary says 20 s, the other says the host talks until 23 s: the tag
      // would land on top of the host.
      const report = good({ secondOpinionSec: 23 });
      expect(statusOf(report, "speech_after_cue")).toBe("fail");
    });

    it("flags a cue far later than the other detector's", () => {
      // Dead air rather than a collision, so the tolerance is wider.
      expect(statusOf(good({ secondOpinionSec: 14 }), "detector_agreement")).toBe("fail");
      expect(statusOf(good({ secondOpinionSec: 18.5 }), "detector_agreement")).toBe("pass");
    });

    it("skips, without flagging, when the other detector found nothing", () => {
      // WHY not a failure: the second detector often finds nothing over a music
      // bed. Failing here would flag nearly every promo and make the review noise.
      const review = reviewTagMix(good({ secondOpinionSec: null }), steadyHistory);
      expect(review.checks.find((c) => c.id === "speech_after_cue")?.status).toBe("skipped");
      expect(review.checks.find((c) => c.id === "detector_agreement")?.status).toBe("skipped");
      expect(review.verdict).toBe("pass");
    });
  });

  describe("cue history", () => {
    it("flags a cue far from where this show's promos normally end", () => {
      // History says speech ends ~10 s before the end; this one ends 22 s before.
      const report = good({ speechEndSec: 8, secondOpinionSec: 8, insertionSec: 8.3 });
      expect(statusOf(report, "cue_history")).toBe("fail");
    });

    it("tolerates ordinary variation", () => {
      const report = good({ speechEndSec: 18, secondOpinionSec: 18, insertionSec: 18.3 });
      expect(statusOf(report, "cue_history")).toBe("pass");
    });

    it("widens the tolerance for a show whose promos genuinely vary", () => {
      const variedHistory = cueHistory([4, 10, 16, 7, 13, 19]);
      const report = good({ speechEndSec: 12, secondOpinionSec: 12, insertionSec: 12.3 });
      expect(statusOf(report, "cue_history", variedHistory)).toBe("pass");
    });

    it("skips until there is enough history to compare against", () => {
      expect(statusOf(good(), "cue_history", cueHistory([10, 10]))).toBe("skipped");
    });

    it("skips for fixed cues, which are constant by definition", () => {
      const report = good({ cueSource: "fixed", speechEndSec: null });
      expect(statusOf(report, "cue_history")).toBe("skipped");
    });
  });

  describe("levels", () => {
    it("accepts brief full-scale peaks, which real approved mixes have", () => {
      expect(statusOf(good({ outputMaxDb: 0, outputNearClipRatio: 0.00003 }), "levels")).toBe("pass");
    });

    it("flags a mix that sits against full scale", () => {
      expect(statusOf(good({ outputMaxDb: 0, outputNearClipRatio: 0.02 }), "levels")).toBe("fail");
    });

    it("flags a tag too far from the promo's level to be matched", () => {
      // The mixer clamps its correction at 18 dB; beyond that the tag is off.
      expect(statusOf(good({ tagMeanDb: -45 }), "levels")).toBe("fail");
    });

    it("skips when levels could not be measured", () => {
      const report = good({ promoMeanDb: null, tagMeanDb: null, outputMaxDb: null, outputNearClipRatio: null });
      expect(statusOf(report, "levels")).toBe("skipped");
    });
  });

  describe("speech recognition as the second opinion on a fixed cue", () => {
    /** A fixed 25.4 s cue (+0.3 s delay), as the auto-approve profiles use. */
    const fixed = (overrides: Partial<TagMixReport> = {}): TagMixReport =>
      good({
        cueSource: "fixed",
        engine: undefined,
        speechEndSec: null,
        insertionSec: 25.7,
        tagDurationSec: 6,
        outputDurationSec: 31.7,
        secondOpinionEngine: "whisper",
        secondOpinionSec: 24.3,
        secondOpinionWords: "on Tunes For Life with Robert Jones.",
        ...overrides,
      });

    it("passes the normal case: the host finishes about a second before the tag", () => {
      const review = reviewTagMix(fixed(), steadyHistory);
      expect(review.verdict).toBe("pass");
      expect(review.checks.find((c) => c.id === "speech_after_cue")?.status).toBe("pass");
    });

    it("flags a promo where the host is still talking when the tag would start", () => {
      // The gap this closes: same length as usual, but the host runs long.
      const review = reviewTagMix(
        fixed({ secondOpinionSec: 27.1, secondOpinionWords: "and that is tomorrow on Tunes For Life." }),
        steadyHistory
      );
      expect(review.verdict).toBe("flag");
      const detail = failedCheckDetails(review).join(" ");
      expect(detail).toMatch(/Speech recognition hears the host until 27\.1s/);
      expect(detail).toMatch(/tomorrow on Tunes For Life/);
    });

    it("does not flag a fixed cue for merely being later than the end of speech", () => {
      // Real: Friends of Radio speech ends 2-4 s before its fixed cue. That is
      // the operator's choice of a safe cue, not a fault.
      const review = reviewTagMix(fixed({ secondOpinionSec: 21.5 }), steadyHistory);
      expect(review.checks.find((c) => c.id === "detector_agreement")?.status).toBe("skipped");
      expect(review.verdict).toBe("pass");
    });

    it("flags an auto cue that the heuristic placed seconds before the last word", () => {
      // Real: Music To You, heuristic 17.5 s, speech recognition 21.3 s.
      const review = reviewTagMix(
        good({
          speechEndSec: 17.5,
          insertionSec: 18.5,
          secondOpinionEngine: "whisper",
          secondOpinionSec: 21.3,
          secondOpinionWords: 'edition of "Music to You."',
        }),
        NO_TAG_REVIEW_HISTORY
      );
      expect(review.verdict).toBe("flag");
      expect(review.checks.find((c) => c.id === "speech_after_cue")?.status).toBe("fail");
    });
  });

  it("reports every failed check, not just the first", () => {
    const review = reviewTagMix(
      good({ secondOpinionSec: 23, outputNearClipRatio: 0.02, outputDurationSec: 33 }),
      steadyHistory
    );
    expect(failedCheckDetails(review)).toHaveLength(3);
  });

  it("never throws on a report with nothing measured", () => {
    const empty: TagMixReport = {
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
    expect(reviewTagMix(empty).verdict).toBe("flag");
  });
});
