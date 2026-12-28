/**
 * holdingTemplateMatcher — reverse-matches a holding-directory filename
 * against a profile's holdingTemplate to recover the airdate.
 *
 * WHY: holding files are RENAMED by applyTemplate() when they enter holding
 * (e.g. "NightwatchSunday_070526.wav" → "NWCH_20260705.wav"). If the queue
 * row for such a file is lost (accidental retry/cleanup click), the templated
 * filename is the only remaining record of which profile owns it and which
 * day it was for. This module turns the template back into a regex so the
 * stranded file can be re-attributed and re-queued.
 */
import { extractAirdate } from "./fileTokenUtils";

export interface HoldingMatch {
  /** YYYY-MM-DD parsed from the filename's date tokens, or null if the template has none. */
  airdate: string | null;
}

/** Escape regex specials in the template's literal (non-token) segments. */
const escapeLiteral = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Converts a holdingTemplate into an anchored regex.
 * Date tokens become named capture groups (compatible with extractAirdate).
 *
 * Other tokens: when the caller knows the profile's actual value (showPrefix,
 * showName), it becomes a literal. Unknown or empty values fall back to a
 * lazy wildcard.
 *
 * ANCHOR RULE: a template must carry at least one date token or a literal
 * with real (alphanumeric) content BEYOND a trailing file extension before it
 * is allowed to match anything. Both halves of this rule were bought with
 * production incidents:
 *   - "{filename}"      → ^.+?$        matched everything (In Tune Radio
 *     claimed a Music To You episode and released it under its own name)
 *   - "{filename}.wav"  → ^.+?\.wav$   the ".wav" literal satisfied the first
 *     version of this rule, so NET News then claimed the same episode —
 *     an extension is shared by every file of that type and anchors nothing.
 */
const templateToRegex = (
  template: string,
  tokenValues: Record<string, string | undefined>
): RegExp | null => {
  if (!template) return null;

  // Anchor check: strip one trailing extension, substitute date tokens with a
  // marker and known token values with their literals, drop unknown tokens —
  // if no alphanumeric content remains, the template can't distinguish files
  // of its type and must never match. (".wav" alone is not an anchor.)
  const anchorSource = template
    .replace(/\.[A-Za-z0-9]+$/, "")
    .replace(/\{[a-zA-Z0-9_-]+\}/g, (m) => {
      const t = m.slice(1, -1);
      if (t === "year" || t === "month" || t === "day") return "DATE";
      return tokenValues[t] ?? "";
    });
  if (!/[A-Za-z0-9]/.test(anchorSource)) return null;

  let pattern = "^";
  // Split into alternating literal / {token} segments.
  const parts = template.split(/(\{[a-zA-Z0-9_-]+\})/);
  for (const part of parts) {
    if (!part) continue;
    const token = part.match(/^\{([a-zA-Z0-9_-]+)\}$/)?.[1];
    if (!token) {
      pattern += escapeLiteral(part);
    } else if (token === "year") {
      // WHY 4-or-2: templates render whatever the source pattern captured.
      pattern += "(?<year>\\d{4}|\\d{2})";
    } else if (token === "month") {
      pattern += "(?<month>\\d{2})";
    } else if (token === "day") {
      pattern += "(?<day>\\d{2})";
    } else if (tokenValues[token]) {
      pattern += escapeLiteral(tokenValues[token]!);
    } else {
      // Unknown token with no known value — match lazily.
      pattern += ".+?";
    }
  }
  pattern += "$";

  try {
    return new RegExp(pattern);
  } catch {
    // WHY: a malformed template must never crash orphan listing.
    return null;
  }
};

/**
 * Attempts to match a holding filename against a holdingTemplate.
 *
 * If the template carries no extension (common — applyTemplate appends the
 * real one at render time), the filename's extension is stripped before the
 * second attempt.
 *
 * @returns match info, or null when the filename doesn't fit the template.
 */
export const matchHoldingFilename = (
  filename: string,
  template: string | undefined | null,
  tokenValues: Record<string, string | undefined> = {}
): HoldingMatch | null => {
  const regex = templateToRegex(template ?? "", tokenValues);
  if (!regex) return null;

  let match = filename.match(regex);
  if (!match && !template!.includes(".")) {
    const withoutExt = filename.replace(/\.[A-Za-z0-9]+$/, "");
    match = withoutExt.match(regex);
  }
  if (!match) return null;

  return { airdate: extractAirdate(match) };
};

// ── Orphan attribution ───────────────────────────────────────────────────────

export interface OrphanCandidate {
  profileId: number;
  template: string | undefined | null;
  /** Profile field values used as literals in the strict pass. */
  tokenValues: Record<string, string | undefined>;
  /** Basenames of this profile's existing queue rows (for the shape tie-break). */
  rowBasenames: string[];
}

export interface OrphanAttribution {
  profileId: number;
  airdate: string | null;
}

/** Digit-stripped shape: "MTY_20260710.wav" → "MTY_#.wav". */
const filenameShape = (name: string): string => name.toLowerCase().replace(/\d+/g, "#");

/**
 * Attributes an orphaned holding file to exactly one profile, or null.
 *
 * Pipeline (each stage must produce EXACTLY ONE winner, else fall through):
 *  1. strict — templates with profile field values as literals. Can fail for a
 *     profile's own file when the field drifted from what the source pattern
 *     captured (e.g. profile says "MTYD" but files render as "MTY_...").
 *  2. loose — all non-date tokens as wildcards (anchor rule still applies).
 *  3. shape tie-break — among multi-matches, the profile whose existing queue
 *     filenames share the orphan's digit-stripped shape ("MTY_#.wav" matches
 *     MTY's history but not MTYW's "MTYW_#.wav").
 *
 * WHY null on ambiguity: re-queueing under the wrong profile releases the
 * file under the wrong name to the wrong folder — strictly worse than asking
 * the operator to handle it manually.
 */
export const attributeOrphan = (
  filename: string,
  candidates: OrphanCandidate[]
): OrphanAttribution | null => {
  const evaluate = (loose: boolean) =>
    candidates
      .map((c) => ({
        candidate: c,
        match: matchHoldingFilename(filename, c.template, loose ? {} : c.tokenValues),
      }))
      .filter((r) => r.match !== null);

  for (const loose of [false, true]) {
    const matches = evaluate(loose);
    if (matches.length === 1) {
      return { profileId: matches[0].candidate.profileId, airdate: matches[0].match!.airdate };
    }
    if (matches.length > 1) {
      const shape = filenameShape(filename);
      const byShape = matches.filter((r) =>
        r.candidate.rowBasenames.some((b) => filenameShape(b) === shape)
      );
      if (byShape.length === 1) {
        return { profileId: byShape[0].candidate.profileId, airdate: byShape[0].match!.airdate };
      }
      // Still ambiguous — refuse rather than guess.
      return null;
    }
  }

  return null;
};
