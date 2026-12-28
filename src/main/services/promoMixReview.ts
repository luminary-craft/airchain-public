/**
 * promoMixReview — automated review of a promo tag mix.
 *
 * WHY this exists:
 *   "Auto-approve" used to mean "approve without looking": the profile setting
 *   alone marked every mix approved, including ones where detection had fallen
 *   back to a guess, the tag overran the end of the promo, or the tag file was
 *   missing and nothing was mixed at all. This module is the look that was
 *   missing. It judges the measurements from one mix (TagMixReport) and returns
 *   "pass" or "flag"; the engine only auto-approves a "pass".
 *
 * Design rules:
 *   - Pure: no I/O, no clock dependence beyond the timestamp. Everything it
 *     needs is passed in, so every rule is unit-tested (promoMixReview.test.ts).
 *   - Fail toward a human: a failed check costs one listen on the To-Do page; a
 *     missed one costs a bad promo on air. Thresholds are set accordingly.
 *   - Calibrated against real aired promos, not theory. Two things
 *     that look like faults are normal here and must NOT be flagged: tags
 *     routinely start over the music tail and run several seconds past the end
 *     of the promo, and approved mixes briefly touch full scale.
 *   - "skipped" is not "fail": when there is not enough information to judge
 *     (no second detector result, too little history) the check is skipped and
 *     does not block approval. Otherwise nearly everything would be flagged and
 *     the review would be ignored.
 *
 * The cross-check ("speech_after_cue", "detector_agreement") is fed by speech
 * recognition (services/speechRecognizer.ts) for every cue type, including the
 * fixed cues. Automatic cues come from speech recognition themselves, so
 * there is no independent detector to compare them with and those two checks
 * are skipped for them. If recognition has no result they are skipped too.
 */
import type { TagMixReport, TagReview, TagReviewCheck } from "../../shared/types";

/**
 * Review thresholds, in one place so they can be tuned against real promos.
 * Durations are seconds; levels are dB.
 */
export const TAG_REVIEW_LIMITS = {
  /** Slack when comparing durations; covers frame/codec rounding in FFmpeg. */
  durationToleranceSec: 0.25,
  /**
   * How far past the end of the promo a tag may START when its cue came from
   * the host's detected last word.
   * WHY it is allowed at all: on some shows (Nightwatch) the host talks right
   * up to the last second, so "last word + the operator's gap" lands just
   * after the promo ends. That is correct, and is what operators do by hand:
   * put the tag on the end and let the file run longer.
   * WHY 3 s: it is the most the gap setting can be (the slider's maximum).
   */
  maxTagStartAfterPromoEndSec: 3,
  /** A promo's length may always differ from the show's norm by this much. */
  promoLengthMinToleranceSec: 1,
  /**
   * The other detector may place the end of speech this far after the tag
   * starts before we call it "speech under the tag".
   * WHY tight: this is the dangerous direction (tag on top of the host).
   */
  speechAfterCueToleranceSec: 0.5,
  /**
   * How much LATER our cue may be than the other detector's before flagging.
   * WHY looser: a late cue only costs dead air under the bed, and the DSP
   * detector's 1.5 s analysis window makes it naturally a little late.
   */
  lateCueToleranceSec: 3,
  /** Approved promos needed before history is trusted as a baseline. */
  minHistory: 4,
  /** A cue is always allowed to differ from the show's norm by at least this. */
  historyMinToleranceSec: 4,
  /** ...or by this many robust standard deviations, whichever is larger. */
  historySigmas: 3,
  /**
   * Largest share of samples allowed within 1 dB of full scale.
   * WHY 0.1%: real approved mixes measure ~0.003% (a few stray peaks, no
   * limiter in the mix). 0.1% is ~30x that — a tag mixed far too hot.
   */
  maxNearClipRatio: 0.001,
  /** Largest level difference the mixer can correct (its clamp is ±18 dB). */
  maxLevelGapDb: 18,
} as const;

/** Median of a non-empty list (mean of the middle two for even lengths). */
const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
};

/**
 * How far a value may sit from the median of `history` before it is unusual:
 * `sigmas` robust standard deviations, but never less than `floor`.
 * Uses MAD so one odd promo in the history does not skew the baseline;
 * 1.4826 scales MAD to a standard deviation for normally distributed data.
 */
const robustTolerance = (history: number[], floor: number): { typical: number; tolerance: number } => {
  const typical = median(history);
  const mad = median(history.map((v) => Math.abs(v - typical)));
  return {
    typical,
    tolerance: Math.max(floor, TAG_REVIEW_LIMITS.historySigmas * 1.4826 * mad),
  };
};

const isNum = (v: number | null | undefined): v is number =>
  typeof v === "number" && Number.isFinite(v);

const secs = (v: number): string => `${v.toFixed(1)}s`;

/** Check 1: the tag is actually in the file. */
const checkTagMixed = (r: TagMixReport): TagReviewCheck =>
  r.mixed
    ? { id: "tag_mixed", status: "pass", detail: "Tag was mixed into the promo." }
    : {
        id: "tag_mixed",
        status: "fail",
        detail: `Tag was NOT mixed in — this promo has no tag. ${r.failureReason ?? "Mix failed."}`,
      };

/** Check 2: the cue came from a detection or a deliberate setting, not a guess. */
const checkCueDetected = (r: TagMixReport): TagReviewCheck => {
  if (r.cueSource === "fallback") {
    return {
      id: "cue_detected",
      status: "fail",
      detail:
        "The end of speech could not be found, so the tag was placed one second before the end as a guess.",
    };
  }
  const how =
    r.cueSource === "auto"
      ? `detected${r.engine ? ` (${r.engine})` : ""}${isNum(r.speechEndSec) ? ` at ${secs(r.speechEndSec)}` : ""}`
      : `set by ${r.cueSource} cue`;
  // Speech recognition is the only automatic method. A cue from one of the
  // older signal-based detectors means recognition had no result and that
  // detector stood in. WHY that is held even on an auto-approve show: over a
  // music bed it can stop a sentence early and put the tag on the host
  // (Music to You Weekend, 12 Dec 2026: 3.3 s early, on the closing line).
  if (r.cueSource === "auto" && (r.engine === "dsp" || r.engine === "silero")) {
    return {
      id: "cue_detected",
      status: "fail",
      detail:
        `Speech recognition could not find the host's last word, so an older, less reliable ` +
        `detector placed the tag${isNum(r.speechEndSec) ? ` (end of speech at ${secs(r.speechEndSec)})` : ""}. ` +
        `Please listen before release.`,
    };
  }
  return { id: "cue_detected", status: "pass", detail: `End of speech ${how}.` };
};

/**
 * Check 3: the mixed file is the length the cue and tag say it should be.
 *
 * The tag may legitimately run past the end of the promo (it usually does), so
 * the expected length is whichever ends later: the promo, or the tag. What is
 * never right is an output whose length matches neither (a truncated or
 * garbled mix), or a tag that starts well after the promo has ended.
 *
 * "Well after" depends on where the cue came from:
 *  - Detected from the host's last word: the tag may start a little after the
 *    promo ends, because the host can speak to the very end and the operator's
 *    gap is added on top (see maxTagStartAfterPromoEndSec). This rule used to
 *    allow no such gap at all, and so flagged every correct mix on a show
 *    whose promos are spoken to the last second (found on Nightwatch, Nov 2026).
 *  - A stored cue (fixed or manual), or the fallback: starting after the promo
 *    ends still means the cue does not fit this promo, e.g. a 25 s cue on a
 *    20 s cut. No allowance.
 */
const checkMixLength = (r: TagMixReport): TagReviewCheck => {
  const tol = TAG_REVIEW_LIMITS.durationToleranceSec;
  const { insertionSec, tagDurationSec, promoDurationSec, outputDurationSec } = r;

  const lateAllowance = r.cueSource === "auto" ? TAG_REVIEW_LIMITS.maxTagStartAfterPromoEndSec : 0;
  if (isNum(insertionSec) && isNum(promoDurationSec) && insertionSec > promoDurationSec + lateAllowance + tol) {
    return {
      id: "mix_length",
      status: "fail",
      detail:
        r.cueSource === "auto"
          ? `The tag starts at ${secs(insertionSec)}, ${secs(insertionSec - promoDurationSec)} after the promo ` +
            `ends (${secs(promoDurationSec)}). That leaves a long silence before the tag.`
          : `The tag starts at ${secs(insertionSec)}, after the promo has already ended ` +
            `(${secs(promoDurationSec)}). The cue is wrong for this promo.`,
    };
  }
  if (!isNum(insertionSec) || !isNum(tagDurationSec) || !isNum(promoDurationSec) || !isNum(outputDurationSec)) {
    return { id: "mix_length", status: "skipped", detail: "Durations could not be measured." };
  }
  const expected = Math.max(promoDurationSec, insertionSec + tagDurationSec);
  const delta = outputDurationSec - expected;
  return Math.abs(delta) > tol
    ? {
        id: "mix_length",
        status: "fail",
        detail:
          `Mixed promo is ${secs(outputDurationSec)} but should be ${secs(expected)} ` +
          `(${secs(Math.abs(delta))} ${delta > 0 ? "too long" : "too short"}). The mix may be damaged.`,
      }
    : { id: "mix_length", status: "pass", detail: `Mixed promo is the expected length (${secs(outputDurationSec)}).` };
};

/**
 * Check 4: the promo itself is the length this show's promos normally are.
 *
 * WHY: auto-approve profiles normally use a FIXED cue, which is
 * only right while the promo keeps its usual structure. A promo that arrives
 * noticeably shorter or longer (a different cut, the wrong file) is the
 * clearest sign a fixed cue will land in the wrong place.
 *
 * @param historyPromoDurationSec - lengths of this show's recent accepted promos
 */
const checkPromoLength = (r: TagMixReport, historyPromoDurationSec: number[]): TagReviewCheck => {
  if (!isNum(r.promoDurationSec)) {
    return { id: "promo_length", status: "skipped", detail: "Promo length could not be measured." };
  }
  const history = historyPromoDurationSec.filter(isNum);
  if (history.length < TAG_REVIEW_LIMITS.minHistory) {
    return {
      id: "promo_length",
      status: "skipped",
      detail: `Not enough accepted promos yet to compare (${history.length} of ${TAG_REVIEW_LIMITS.minHistory}).`,
    };
  }
  const { typical, tolerance } = robustTolerance(history, TAG_REVIEW_LIMITS.promoLengthMinToleranceSec);
  return Math.abs(r.promoDurationSec - typical) > tolerance
    ? {
        id: "promo_length",
        status: "fail",
        detail:
          `This promo is ${secs(r.promoDurationSec)} long, but this show's promos are usually ` +
          `${secs(typical)} (allowed ±${secs(tolerance)}). The usual cue may not fit it.`,
      }
    : { id: "promo_length", status: "pass", detail: "Promo is its usual length." };
};

/**
 * Checks 5 and 6: cross-check against the other detector.
 *
 * Asymmetric on purpose. If the other detector hears speech after the tag
 * starts, the tag may be on top of the host (tight tolerance). If our cue is
 * merely later than the other detector's, the cost is dead air (loose).
 */
const checkSecondOpinion = (r: TagMixReport): TagReviewCheck[] => {
  const second = r.secondOpinionSec;
  if (!isNum(second) || !isNum(r.insertionSec)) {
    const detail =
      second === null
        ? "The second detector found no speech to compare against."
        : "No second detector was run for this cue.";
    return [
      { id: "speech_after_cue", status: "skipped", detail },
      { id: "detector_agreement", status: "skipped", detail },
    ];
  }

  // Say who heard it. Speech recognition can also quote what it heard, which
  // lets the operator judge the flag without opening the file.
  const who = r.secondOpinionEngine === "whisper" ? "Speech recognition" : "A second detector";
  const heard =
    r.secondOpinionEngine === "whisper" && r.secondOpinionWords
      ? ` (last words: "${r.secondOpinionWords.slice(-50).trim()}")`
      : "";

  const checks: TagReviewCheck[] = [];
  const intoTag = second - r.insertionSec;
  checks.push(
    intoTag > TAG_REVIEW_LIMITS.speechAfterCueToleranceSec
      ? {
          id: "speech_after_cue",
          status: "fail",
          detail:
            `${who} hears the host until ${secs(second)}, ${secs(intoTag)} after the tag starts ` +
            `(${secs(r.insertionSec)})${heard}. The tag may be on top of the host.`,
        }
      : { id: "speech_after_cue", status: "pass", detail: "No speech detected under the tag." }
  );

  // "Our cue is later" only makes sense against a detected cue.
  if (isNum(r.speechEndSec)) {
    const late = r.speechEndSec - second;
    checks.push(
      late > TAG_REVIEW_LIMITS.lateCueToleranceSec
        ? {
            id: "detector_agreement",
            status: "fail",
            detail:
              `Detectors disagree: the cue is at ${secs(r.speechEndSec)} but ${who.toLowerCase()} puts ` +
              `the end of speech at ${secs(second)}${heard}. The tag may start late.`,
          }
        : {
            id: "detector_agreement",
            status: "pass",
            // WHY the numbers: this used to say "agree" even when the two were
            // seconds apart in the harmless direction, which read as wrong.
            detail:
              Math.abs(late) <= 1
                ? "Both detectors agree on the end of speech."
                : `Detectors are ${secs(Math.abs(late))} apart (cue ${secs(r.speechEndSec)}, ` +
                  `${who.toLowerCase()} ${secs(second)}), within what is allowed.`,
          }
    );
  } else {
    checks.push({
      id: "detector_agreement",
      status: "skipped",
      detail: "Cue was not detected, so there is nothing to compare.",
    });
  }
  return checks;
};

/**
 * Check 7: the cue is where this show's promos normally end.
 *
 * Measured as seconds between end of speech and end of file, because a show's
 * promos share a structure (talk, then a music tail of similar length) even
 * when total length varies.
 *
 * @param historyBeforeEofSec - the same measure for recent approved promos
 */
const checkCueHistory = (r: TagMixReport, historyBeforeEofSec: number[]): TagReviewCheck => {
  if (r.cueSource !== "auto" || !isNum(r.speechEndSec) || !isNum(r.promoDurationSec)) {
    return { id: "cue_history", status: "skipped", detail: "Only detected cues are compared with history." };
  }
  const history = historyBeforeEofSec.filter(isNum);
  if (history.length < TAG_REVIEW_LIMITS.minHistory) {
    return {
      id: "cue_history",
      status: "skipped",
      detail: `Not enough approved promos yet to compare (${history.length} of ${TAG_REVIEW_LIMITS.minHistory}).`,
    };
  }

  const beforeEof = r.promoDurationSec - r.speechEndSec;
  const { typical, tolerance } = robustTolerance(history, TAG_REVIEW_LIMITS.historyMinToleranceSec);
  const off = Math.abs(beforeEof - typical);

  return off > tolerance
    ? {
        id: "cue_history",
        status: "fail",
        detail:
          `Speech ends ${secs(beforeEof)} before the end, but this show's promos usually end ` +
          `about ${secs(typical)} before it (allowed ±${secs(tolerance)}).`,
      }
    : { id: "cue_history", status: "pass", detail: "Cue is in line with this show's recent promos." };
};

/** Check 8: the mix is not slammed against full scale, and the tag level could be matched. */
const checkLevels = (r: TagMixReport): TagReviewCheck => {
  let judged = false;

  if (isNum(r.outputNearClipRatio)) {
    judged = true;
    if (r.outputNearClipRatio > TAG_REVIEW_LIMITS.maxNearClipRatio) {
      return {
        id: "levels",
        status: "fail",
        detail:
          `${(r.outputNearClipRatio * 100).toFixed(2)}% of the mix is at full scale ` +
          `— the tag is too loud and is probably distorting.`,
      };
    }
  }

  if (isNum(r.promoMeanDb) && isNum(r.tagMeanDb)) {
    judged = true;
    const gap = Math.abs(r.promoMeanDb - r.tagMeanDb);
    if (gap > TAG_REVIEW_LIMITS.maxLevelGapDb) {
      return {
        id: "levels",
        status: "fail",
        detail:
          `Tag and promo levels are ${gap.toFixed(0)} dB apart, more than the mixer can match ` +
          `(${TAG_REVIEW_LIMITS.maxLevelGapDb} dB). The tag will sound too ${r.tagMeanDb < r.promoMeanDb ? "quiet" : "loud"}.`,
      };
    }
  }

  return judged
    ? { id: "levels", status: "pass", detail: "Levels are normal; tag matched to the promo." }
    : { id: "levels", status: "skipped", detail: "Levels could not be measured." };
};

/**
 * What this show's recent ACCEPTED promos looked like — the baseline two of
 * the checks compare against. Order does not matter.
 */
export interface TagReviewHistory {
  /** Seconds between end of speech and end of file (detected cues only). */
  cueBeforeEofSec: number[];
  /** Promo lengths before mixing (all cue sources). */
  promoDurationSec: number[];
}

/** History for a show with no accepted promos yet; both baseline checks skip. */
export const NO_TAG_REVIEW_HISTORY: TagReviewHistory = { cueBeforeEofSec: [], promoDurationSec: [] };

/**
 * Review one tag mix.
 *
 * @param report - measurements from PromoTagService.processTagMix
 * @param history - this profile's recent accepted promos (see
 *   TagReviewHistory). Defaults to none, which skips the baseline checks.
 * @returns verdict "flag" if any check failed, otherwise "pass". Never throws:
 *   a review that cannot run must not stop a promo being processed, so on an
 *   unexpected error it returns "flag" and lets a person decide.
 */
export function reviewTagMix(
  report: TagMixReport,
  history: TagReviewHistory = NO_TAG_REVIEW_HISTORY
): TagReview {
  const reviewedAt = new Date().toISOString();
  try {
    const checks: TagReviewCheck[] = [checkTagMixed(report)];
    // WHY stop here: when nothing was mixed the remaining measurements describe
    // a mix that does not exist, and their failures would only bury the cause.
    if (report.mixed) {
      checks.push(
        checkCueDetected(report),
        checkMixLength(report),
        checkPromoLength(report, history?.promoDurationSec ?? []),
        ...checkSecondOpinion(report),
        checkCueHistory(report, history?.cueBeforeEofSec ?? []),
        checkLevels(report)
      );
    }
    const verdict = checks.some((c) => c.status === "fail") ? "flag" : "pass";
    return { verdict, checks, report, reviewedAt };
  } catch (err) {
    return {
      verdict: "flag",
      checks: [
        {
          id: "tag_mixed",
          status: "fail",
          detail: `Automated review could not run (${err instanceof Error ? err.message : String(err)}). Please listen before approving.`,
        },
      ],
      report,
      reviewedAt,
    };
  }
}

/**
 * A report for a mix that never produced measurements (the mixer threw).
 * Reviewing it always yields "flag", with the reason shown to the operator.
 */
export function failedMixReport(reason: string): TagMixReport {
  return {
    mixed: false,
    failureReason: reason,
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
}

/** The operator-facing reasons a review was flagged (empty for a pass). */
export function failedCheckDetails(review: TagReview): string[] {
  return review.checks.filter((c) => c.status === "fail").map((c) => c.detail);
}
