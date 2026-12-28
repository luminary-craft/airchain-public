/**
 * fileTokenUtils - Shared utilities for filename token parsing and template substitution.
 *
 * WHY this file exists:
 *   Several parts of the pipeline (dedupe checks, metadata injection, hold-release filename
 *   construction, release-scheduler renaming) all previously compiled and ran the same profile
 *   filePattern regex independently for every file. Centralising the logic here means:
 *
 *   1. The regex is compiled and run exactly ONCE per file instead of 3-4 times.
 *   2. Token substitution logic is consistent — adding a new token (e.g. {hour}) only
 *      needs to happen in one place.
 *   3. Airdate extraction and padding is canonical, preventing subtle date-key mismatches
 *      between the engine, calendar service, and release scheduler.
 *
 * Usage pattern in processJob():
 *   const match  = parseFilenameTokens(basename, profile.source.filePattern);
 *   const tokens = buildTokenMap(match, profile);   // enriched with showName, filename, …
 *   // Thread match + tokens into buildOutputPaths / injectMetadata / handleHoldRelease
 */

/**
 * Parses a filename using a profile's filePattern regex.
 *
 * Returns the full RegExpMatchArray (with .groups) or null if the pattern is
 * empty, invalid, or produces no match. Callers should treat null as "no tokens".
 *
 * @param filename - Basename of the file to match (no directory component)
 * @param pattern  - Regex string from profile.source.filePattern
 */
export function parseFilenameTokens(filename: string, pattern: string): RegExpMatchArray | null {
  if (!pattern) return null;
  try {
    return filename.match(new RegExp(pattern));
  } catch {
    // WHY: An invalid pattern must never crash the pipeline; treat as "no tokens available".
    return null;
  }
}

/**
 * Extracts a zero-padded YYYY-MM-DD airdate string from a parsed filename match.
 *
 * Returns null when the match is missing year / month / day named groups.
 *
 * WHY the padding: token groups from user-written regexes may be non-padded
 * (e.g. month captured as "1" instead of "01"). The calendar UI and release queue
 * both key on padded YYYY-MM-DD, so normalising here prevents silent date mismatches
 * where "2024-01-05" and "2024-1-5" appear to be different days.
 *
 * @param match - Result of parseFilenameTokens(), or null
 */
export function extractAirdate(match: RegExpMatchArray | null): string | null {
  const groups = match?.groups;
  if (!groups?.year || !groups.month || !groups.day) return null;

  const yyyy = expandYear(groups.year);
  const mm   = String(groups.month).padStart(2, "0");
  const dd   = String(groups.day).padStart(2, "0");

  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Extracts a Date object (local midnight) from a filename using the pattern's
 * named capture groups (year, month, day).
 *
 * WHY this exists alongside extractAirdate():
 *   extractAirdate returns a YYYY-MM-DD string for database keys.
 *   extractFilenameDate returns a Date for date comparison (today+future filtering).
 *   Both use parseFilenameTokens internally but serve different consumers:
 *   - Watcher date filter and FTP poller need Date comparison
 *   - Release queue and calendar need string keys
 *
 * WHY local midnight (not UTC): The "today+future" comparison uses local midnight
 * as the boundary. UTC would shift dates for timezones west of UTC — e.g.
 * "2026-04-08" becomes April 7 at 7pm CDT, causing today's file to be filtered out.
 *
 * @param filename - Basename of the file to extract date from
 * @param pattern  - Regex string with (?<year>), (?<month>), (?<day>) groups
 * @returns Date at local midnight, or null if extraction fails
 */
export function extractFilenameDate(
  filename: string,
  pattern: string
): Date | null {
  const match = parseFilenameTokens(filename, pattern);
  const groups = match?.groups;
  if (!groups?.year || !groups.month || !groups.day) return null;

  const year = Number(expandYear(groups.year));
  const month = Number(groups.month) - 1; // JS months are 0-indexed
  const day = Number(groups.day);

  const d = new Date(year, month, day);
  if (Number.isNaN(d.getTime())) return null;

  return d;
}

/**
 * Expands a 2-digit year to 4 digits. All 2-digit values map to 2000-2099
 * because broadcast syndication files are always contemporary.
 *
 * 4-digit years pass through unchanged.
 */
function expandYear(raw: string): string {
  const n = Number(raw);
  if (raw.length <= 2) return String(2000 + n);
  return String(n);
}

/**
 * Substitutes {namedToken} placeholders in a template string, and optionally
 * also replaces legacy $N numbered-group placeholders.
 *
 * Supported token syntax:
 *   {year}, {month}, {day}, {filename}, {showName}, {showPrefix}, and any other
 *   key present in the `tokens` map.
 *   $1, $2, … (legacy numbered-group syntax — only applied when `match` is provided)
 *
 * @param template - Template string, e.g. "{showName}_{year}{month}{day}"
 * @param tokens   - Named token map (e.g. from buildTokenMap or match.groups)
 * @param match    - Optional original RegExpMatchArray for $N back-reference support
 *
 * WHY three separate copies of this logic existed before:
 *   - ProfileEngine.applyParsedValues()  (metadata templates)
 *   - ReleaseScheduler.releaseFile()     (release filename)
 *   - SourceTab block-builder preview    (renderer)
 *   Each rolled its own replacement loop, so adding a new token required changes in
 *   three places and risked subtle behavioural drift. This function is the single source
 *   of truth for all server-side template substitution.
 */
export function applyTemplate(
  template: string,
  tokens: Record<string, string>,
  match?: RegExpMatchArray | null
): string {
  let result = template;

  // ── Date tokens (year, month, day) with optional arithmetic ─────────────
  // WHY resolved together BEFORE plain tokens: arithmetic like {day-11} can
  // roll into a different month/year (April 11 − 11 = March 31). If {month}
  // were replaced first as "04", the rolled month would be lost. Computing
  // a single adjusted Date and using it for ALL date tokens ensures that
  // {year}, {month}, and {day±N} are consistent after rollover.
  if (tokens.year && tokens.month && tokens.day) {
    const dateTokenPattern = /\{(year|month|day)([+-]\d+)?\}/;
    if (dateTokenPattern.test(result)) {
      const baseDate = new Date(
        Number(expandYear(tokens.year)),
        Number(tokens.month) - 1,
        Number(tokens.day)
      );

      // Sum arithmetic offsets across all date tokens in the template
      let dayOffset = 0, monthOffset = 0, yearOffset = 0;
      for (const m of result.matchAll(/\{(year|month|day)([+-]\d+)\}/g)) {
        const offset = parseInt(m[2], 10);
        if (m[1] === "day")   dayOffset   += offset;
        if (m[1] === "month") monthOffset += offset;
        if (m[1] === "year")  yearOffset  += offset;
      }

      // Apply all offsets to get one adjusted date
      const adjusted = new Date(baseDate);
      adjusted.setFullYear(adjusted.getFullYear() + yearOffset);
      adjusted.setMonth(adjusted.getMonth() + monthOffset);
      adjusted.setDate(adjusted.getDate() + dayOffset);

      // Replace all date tokens (plain and arithmetic) with adjusted values
      result = result.replace(/\{(year|month|day)([+-]\d+)?\}/g, (_, field) => {
        if (field === "year")  return String(adjusted.getFullYear());
        if (field === "month") return String(adjusted.getMonth() + 1).padStart(2, "0");
        return String(adjusted.getDate()).padStart(2, "0");
      });
    }
  }

  // ── Remaining plain tokens ──────────────────────────────────────────────
  for (const [key, value] of Object.entries(tokens)) {
    result = result.replace(new RegExp(`\\{${key}\\}`, "g"), value ?? "");
  }

  // Replace legacy $N numbered-group placeholders (only when a match is available)
  if (match) {
    result = result.replace(/\$(\d+)/g, (_, num) => {
      const index = parseInt(num, 10);
      return match[index] ?? "";
    });
  }

  return result;
}

/**
 * Builds the canonical token map used for template substitution throughout the
 * processing chain.
 *
 * WHY a single map: merging profile-level static tokens (showName, showPrefix) with
 * per-file dynamic tokens (year, month, day, filename) in one place means every
 * template — metadata title, holding filename, release filename — draws from the same
 * source without each call site having to remember which tokens to add.
 *
 * @param match     - Result of parseFilenameTokens(), or null
 * @param inputBase - Filename without extension, used as the {filename} token
 * @param profile   - Profile providing static tokens (showName, showPrefix)
 */
export function buildTokenMap(
  match: RegExpMatchArray | null,
  inputBase: string,
  profile: { showName?: string; showPrefix?: string }
): Record<string, string> {
  const groups = match?.groups ?? {};

  // Expand 2-digit year to 4-digit in the token map.
  // WHY: User regex patterns like MM-DD-YY capture year as "26". If we leave it
  // as-is, templates like "{year}/{month}/{day}" produce "26/04/10" instead of
  // "2026/04/10" — breaking CART dates and holding filenames. The expandYear
  // function maps 2-digit values to 2000+n (broadcast files are always contemporary).
  if (groups.year) {
    groups.year = expandYear(groups.year);
  }

  // ── Day-of-week tokens ──────────────────────────────────────────────────
  // WHY: Users want to embed the weekday of the program's airdate in release
  // filenames (e.g. "ShowName_Monday.wav"). Computed here once — from the same
  // year/month/day captured by the filename regex — so both main and promo
  // templates get consistent values without each template having to reparse.
  // Produces:
  //   dayOfWeek       → long name  ("Monday")
  //   dayOfWeekShort  → short name ("Mon")
  // Both are empty strings when year/month/day are not all present.
  let dayOfWeek = "";
  let dayOfWeekShort = "";
  if (groups.year && groups.month && groups.day) {
    const y = Number(groups.year);
    const m = Number(groups.month) - 1;
    const d = Number(groups.day);
    const date = new Date(y, m, d);
    if (!Number.isNaN(date.getTime())) {
      dayOfWeek = date.toLocaleDateString("en-US", { weekday: "long" });
      dayOfWeekShort = date.toLocaleDateString("en-US", { weekday: "short" });
    }
  }

  return {
    // Static profile-level tokens available in all templates
    showName:   profile.showName   ?? "",
    showPrefix: profile.showPrefix ?? "",
    // Dynamic per-file tokens from regex named groups (year already expanded above)
    ...groups,
    // Derived weekday tokens (set AFTER spreading groups so they cannot be
    // accidentally overwritten by a user regex group with the same name).
    dayOfWeek,
    dayOfWeekShort,
    // {filename} is always the input basename without extension
    // WHY: this token is set AFTER spreading groups so it cannot be accidentally
    // overwritten by a user regex group also named "filename".
    filename: inputBase,
  };
}
