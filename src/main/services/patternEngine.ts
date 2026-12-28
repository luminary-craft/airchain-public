/**
 * Pattern Engine - Date token expansion and pattern matching.
 *
 * Features:
 * - Date token definitions (YYYY, MM, DD, etc.)
 * - Pattern compilation with named capture groups
 * - Pattern testing against filenames
 * - Auto-detection of date patterns from filenames
 * - Industry preset patterns
 */
import type {
  DateToken,
  PatternTemplate,
  PatternMatch,
  PatternDetectionResult,
  MetadataPreset,
} from "../../shared/types";

/**
 * Available date tokens for pattern building.
 */
export const DATE_TOKENS: DateToken[] = [
  { token: "YYYY", description: "4-digit year", regex: "\\d{4}", example: "2025" },
  { token: "YY", description: "2-digit year", regex: "\\d{2}", example: "25" },
  { token: "MM", description: "Month (01-12)", regex: "(?:0[1-9]|1[0-2])", example: "01" },
  { token: "M", description: "Month (1-12)", regex: "(?:[1-9]|1[0-2])", example: "1" },
  { token: "DD", description: "Day (01-31)", regex: "(?:0[1-9]|[12]\\d|3[01])", example: "18" },
  { token: "D", description: "Day (1-31)", regex: "(?:[1-9]|[12]\\d|3[01])", example: "18" },
  { token: "HH", description: "Hour 24h (00-23)", regex: "(?:[01]\\d|2[0-3])", example: "14" },
  { token: "hh", description: "Hour 12h (01-12)", regex: "(?:0[1-9]|1[0-2])", example: "02" },
  { token: "mm", description: "Minutes (00-59)", regex: "[0-5]\\d", example: "30" },
  { token: "ss", description: "Seconds (00-59)", regex: "[0-5]\\d", example: "45" },
  {
    token: "MMM",
    description: "Month abbrev",
    regex: "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)",
    example: "Jan",
  },
  {
    token: "MMMM",
    description: "Month full",
    regex:
      "(?:January|February|March|April|May|June|July|August|September|October|November|December)",
    example: "January",
  },
  {
    token: "ddd",
    description: "Day abbrev",
    regex: "(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)",
    example: "Sat",
  },
  {
    token: "dddd",
    description: "Day full",
    regex: "(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)",
    example: "Saturday",
  },
];

/**
 * Industry preset patterns.
 */
export const PATTERN_PRESETS: PatternTemplate[] = [
  {
    id: "radio-yymmdd",
    name: "Radio Station (YYMMDD)",
    description: "Format: CALLSIGN_YYMMDD_Show.wav",
    pattern:
      "^(?<prefix>[A-Z]+)_?(?<year>\\d{2})(?<month>\\d{2})(?<day>\\d{2})_?(?<suffix>.+)?\\.[a-zA-Z0-9]+$",
    example: "WABC_250118_Morning.wav",
  },
  {
    id: "radio-mmddyy",
    name: "Radio Station (MMDDYY)",
    description: "Format: CALLSIGN-MMDDYY.wav",
    pattern: "^(?<prefix>[A-Z]+)-?(?<month>\\d{2})(?<day>\\d{2})(?<year>\\d{2})\\.[a-zA-Z0-9]+$",
    example: "WXYZ-011825.wav",
  },
  {
    id: "podcast-ep",
    name: "Podcast (Episode)",
    description: "Format: ShowName_EpXX_YYYYMMDD.mp3",
    pattern:
      "^(?<show>.+)_Ep(?<episode>\\d+)_(?<year>\\d{4})(?<month>\\d{2})(?<day>\\d{2})\\.[a-zA-Z0-9]+$",
    example: "MyPodcast_Ep42_20250118.mp3",
  },
  {
    id: "date-iso",
    name: "ISO Date",
    description: "Format: YYYY-MM-DD_*.ext",
    pattern: "^(?<year>\\d{4})-(?<month>\\d{2})-(?<day>\\d{2})_?(?<suffix>.*)\\.[a-zA-Z0-9]+$",
    example: "2025-01-18_show.wav",
  },
  {
    id: "date-us",
    name: "US Date",
    description: "Format: MM-DD-YYYY_*.ext",
    pattern: "^(?<month>\\d{2})-(?<day>\\d{2})-(?<year>\\d{4})_?(?<suffix>.*)\\.[a-zA-Z0-9]+$",
    example: "01-18-2025_recording.wav",
  },
  {
    id: "simple-yyyymmdd",
    name: "Simple (YYYYMMDD)",
    description: "Format: *YYYYMMDD*.ext",
    pattern: "(?<year>\\d{4})(?<month>\\d{2})(?<day>\\d{2})",
    example: "show_20250118.wav",
  },
  {
    id: "simple-yymmdd",
    name: "Simple (YYMMDD)",
    description: "Format: *YYMMDD*.ext",
    pattern: "(?<year>\\d{2})(?<month>\\d{2})(?<day>\\d{2})",
    example: "ABC250118.wav",
  },
];

/**
 * Metadata injection presets for common broadcast formats.
 */
export const METADATA_PRESETS: MetadataPreset[] = [
  {
    id: "radio-daily-show",
    name: "Daily Radio Show",
    description: "For shows with call letters and date like ABC250118.wav",
    parserRegex: "^([A-Z]{3})(\\d{2})(\\d{2})(\\d{2})\\.[a-zA-Z0-9]+$",
    map: {
      title: "$1 Show - 20$2-$3-$4",
      artist: "Station Name",
      cutId: "$1$2$3$4",
    },
    cart: {
      categoryId: "LONG",
      outcue: "...end of show",
      startDate: "20$2-$3-$4",
      endDate: "",
    },
    example: {
      filename: "ABC250118.wav",
      result: {
        title: "ABC Show - 2025-01-18",
        artist: "Station Name",
        cutId: "ABC250118",
        categoryId: "LONG",
      },
    },
  },
  {
    id: "podcast-episode",
    name: "Podcast Episode",
    description: "For podcast files like ShowName_Ep42_20250118.mp3",
    parserRegex: "^(.+)_Ep(\\d+)_(\\d{4})(\\d{2})(\\d{2})\\.[a-zA-Z0-9]+$",
    map: {
      title: "$1 - Episode $2",
      artist: "$1",
      cutId: "$1_EP$2",
    },
    cart: {
      categoryId: "PODCAST",
      outcue: "",
      startDate: "$3-$4-$5",
      endDate: "",
    },
    example: {
      filename: "MyPodcast_Ep42_20250118.mp3",
      result: {
        title: "MyPodcast - Episode 42",
        artist: "MyPodcast",
        cutId: "MyPodcast_EP42",
        categoryId: "PODCAST",
      },
    },
  },
  {
    id: "iso-date-format",
    name: "ISO Date Format",
    description: "For files like 2025-01-18_ShowName.wav",
    parserRegex: "^(\\d{4})-(\\d{2})-(\\d{2})_(.+)\\.[a-zA-Z0-9]+$",
    map: {
      title: "$4 - $1-$2-$3",
      artist: "",
      cutId: "$4_$1$2$3",
    },
    cart: {
      categoryId: "",
      outcue: "",
      startDate: "$1-$2-$3",
      endDate: "",
    },
    example: {
      filename: "2025-01-18_MorningNews.wav",
      result: {
        title: "MorningNews - 2025-01-18",
        artist: "",
        cutId: "MorningNews_20250118",
        categoryId: "",
      },
    },
  },
  {
    id: "syndicated-show",
    name: "Syndicated Show",
    description: "For syndicated content with show codes like TALK20250118A.wav",
    parserRegex: "^([A-Z]{4})(\\d{4})(\\d{2})(\\d{2})([A-Z])\\.[a-zA-Z0-9]+$",
    map: {
      title: "$1 - Part $5",
      artist: "Syndication",
      cutId: "$1$2$3$4$5",
    },
    cart: {
      categoryId: "SYND",
      outcue: "",
      startDate: "$2-$3-$4",
      endDate: "",
    },
    example: {
      filename: "TALK20250118A.wav",
      result: {
        title: "TALK - Part A",
        artist: "Syndication",
        cutId: "TALK20250118A",
        categoryId: "SYND",
      },
    },
  },
  {
    id: "news-segment",
    name: "News Segment",
    description: "For news segments like NEWS_20250118_1400.wav",
    parserRegex: "^([A-Z]+)_(\\d{4})(\\d{2})(\\d{2})_(\\d{2})(\\d{2})\\.[a-zA-Z0-9]+$",
    map: {
      title: "$1 - $2-$3-$4 $5:$6",
      artist: "News Department",
      cutId: "$1_$2$3$4_$5$6",
    },
    cart: {
      categoryId: "NEWS",
      outcue: "",
      startDate: "$2-$3-$4",
      endDate: "$2-$3-$4",
    },
    example: {
      filename: "NEWS_20250118_1400.wav",
      result: {
        title: "NEWS - 2025-01-18 14:00",
        artist: "News Department",
        cutId: "NEWS_20250118_1400",
        categoryId: "NEWS",
      },
    },
  },
];

/**
 * Expands date tokens in a pattern to their regex equivalents.
 */
export function expandTokens(pattern: string): string {
  let expanded = pattern;

  // Sort tokens by length (longest first) to avoid partial replacements
  const sortedTokens = [...DATE_TOKENS].sort((a, b) => b.token.length - a.token.length);

  for (const token of sortedTokens) {
    // Create named capture group for each token
    const groupName = token.token.toLowerCase();
    const replacement = `(?<${groupName}>${token.regex})`;
    expanded = expanded.replace(new RegExp(`\\{${token.token}\\}`, "g"), replacement);
  }

  return expanded;
}

/**
 * Tests a pattern against a filename.
 */
export function testPattern(pattern: string, filename: string): PatternMatch {
  try {
    const regex = new RegExp(pattern, "i");
    const match = filename.match(regex);

    if (!match) {
      return {
        matched: false,
        filename,
        captureGroups: {},
        highlightRanges: [],
      };
    }

    // Extract named capture groups
    const captureGroups: Record<string, string> = {};
    if (match.groups) {
      for (const [key, value] of Object.entries(match.groups)) {
        if (value !== undefined) {
          captureGroups[key] = value;
        }
      }
    }

    // Calculate highlight ranges
    const highlightRanges: Array<{ start: number; end: number; group: string }> = [];
    const fullMatchStart = match.index || 0;

    // Try to extract date from captures
    let extractedDate: Date | undefined;
    if (captureGroups.year && captureGroups.month && captureGroups.day) {
      let year = parseInt(captureGroups.year, 10);
      // Handle 2-digit years
      if (year < 100) {
        year += year > 50 ? 1900 : 2000;
      }
      const month = parseInt(captureGroups.month, 10) - 1;
      const day = parseInt(captureGroups.day, 10);

      const date = new Date(year, month, day);
      if (!isNaN(date.getTime())) {
        extractedDate = date;
      }
    }

    // Add highlight for full match
    highlightRanges.push({
      start: fullMatchStart,
      end: fullMatchStart + match[0].length,
      group: "match",
    });

    return {
      matched: true,
      filename,
      extractedDate,
      captureGroups,
      highlightRanges,
    };
  } catch (error) {
    return {
      matched: false,
      filename,
      captureGroups: {},
      highlightRanges: [],
    };
  }
}

/**
 * Tests a pattern against multiple filenames.
 */
export function testPatternBatch(pattern: string, filenames: string[]): PatternMatch[] {
  return filenames.map((filename) => testPattern(pattern, filename));
}

/**
 * Attempts to auto-detect a date pattern from a list of filenames.
 */
export function detectPattern(filenames: string[]): PatternDetectionResult {
  if (filenames.length === 0) {
    return {
      pattern: "",
      confidence: 0,
      matchCount: 0,
      totalFiles: 0,
      suggestedTokens: [],
    };
  }

  // Filter to only audio files
  const audioFiles = filenames.filter((f) => /\.(wav|mp3|flac|aac|ogg|m4a)$/i.test(f));

  if (audioFiles.length === 0) {
    return {
      pattern: "",
      confidence: 0,
      matchCount: 0,
      totalFiles: filenames.length,
      suggestedTokens: [],
    };
  }

  // Test each preset pattern
  let bestMatch: {
    preset: PatternTemplate;
    matchCount: number;
    confidence: number;
  } | null = null;

  for (const preset of PATTERN_PRESETS) {
    const results = testPatternBatch(preset.pattern, audioFiles);
    const matchCount = results.filter((r) => r.matched).length;
    const confidence = matchCount / audioFiles.length;

    if (!bestMatch || confidence > bestMatch.confidence) {
      bestMatch = { preset, matchCount, confidence };
    }
  }

  if (bestMatch && bestMatch.confidence >= 0.5) {
    // Determine which tokens are used
    const suggestedTokens: string[] = [];
    if (bestMatch.preset.pattern.includes("year")) suggestedTokens.push("YYYY");
    if (bestMatch.preset.pattern.includes("month")) suggestedTokens.push("MM");
    if (bestMatch.preset.pattern.includes("day")) suggestedTokens.push("DD");

    return {
      pattern: bestMatch.preset.pattern,
      confidence: bestMatch.confidence,
      matchCount: bestMatch.matchCount,
      totalFiles: audioFiles.length,
      suggestedTokens,
    };
  }

  // No good match found, try to build a basic pattern
  // Look for common numeric sequences
  const numericPattern = /\d{6,8}/;
  const numericMatches = audioFiles.filter((f) => numericPattern.test(f));

  if (numericMatches.length >= audioFiles.length * 0.5) {
    // Check if it's YYYYMMDD or YYMMDD
    const has8Digits = audioFiles.some((f) => /\d{8}/.test(f));

    return {
      pattern: has8Digits
        ? "(?<year>\\d{4})(?<month>\\d{2})(?<day>\\d{2})"
        : "(?<year>\\d{2})(?<month>\\d{2})(?<day>\\d{2})",
      confidence: numericMatches.length / audioFiles.length,
      matchCount: numericMatches.length,
      totalFiles: audioFiles.length,
      suggestedTokens: has8Digits ? ["YYYY", "MM", "DD"] : ["YY", "MM", "DD"],
    };
  }

  return {
    pattern: "",
    confidence: 0,
    matchCount: 0,
    totalFiles: audioFiles.length,
    suggestedTokens: [],
  };
}

/**
 * Gets all available date tokens.
 */
export function getDateTokens(): DateToken[] {
  return DATE_TOKENS;
}

/**
 * Gets all preset patterns.
 */
export function getPresetPatterns(): PatternTemplate[] {
  return PATTERN_PRESETS;
}

/**
 * Validates a regex pattern.
 */
export function validatePattern(pattern: string): { valid: boolean; error?: string } {
  try {
    new RegExp(pattern);
    return { valid: true };
  } catch (error) {
    return {
      valid: false,
      error: error instanceof Error ? error.message : "Invalid pattern",
    };
  }
}

/**
 * Gets all metadata presets.
 */
export function getMetadataPresets(): MetadataPreset[] {
  return METADATA_PRESETS;
}

/**
 * Applies a metadata preset template to a filename.
 * Returns the extracted field values or null if pattern doesn't match.
 */
export function applyMetadataPreset(
  preset: MetadataPreset,
  filename: string
): Record<string, string> | null {
  try {
    const regex = new RegExp(preset.parserRegex);
    const match = filename.match(regex);

    if (!match) {
      return null;
    }

    const applyTemplate = (template: string): string => {
      return template.replace(/\$(\d+)/g, (_, n) => match[parseInt(n, 10)] || "");
    };

    return {
      title: applyTemplate(preset.map.title),
      artist: applyTemplate(preset.map.artist),
      cutId: applyTemplate(preset.map.cutId),
      categoryId: applyTemplate(preset.cart.categoryId),
      outcue: preset.cart.outcue,
      startDate: preset.cart.startDate ? applyTemplate(preset.cart.startDate) : "",
      endDate: preset.cart.endDate ? applyTemplate(preset.cart.endDate) : "",
    };
  } catch {
    return null;
  }
}

/**
 * Tests a metadata parser regex against a filename and applies templates.
 * Returns the extracted field values or null if pattern doesn't match.
 */
export function testMetadataParser(
  parserRegex: string,
  filename: string,
  map: { title: string; artist: string; cutId: string },
  cart: { categoryId: string; outcue: string; startDate?: string; endDate?: string }
): Record<string, string> | null {
  try {
    const regex = new RegExp(parserRegex);
    const match = filename.match(regex);

    if (!match) {
      return null;
    }

    const applyTemplate = (template: string): string => {
      return template.replace(/\$(\d+)/g, (_, n) => match[parseInt(n, 10)] || "");
    };

    return {
      title: applyTemplate(map.title),
      artist: applyTemplate(map.artist),
      cutId: applyTemplate(map.cutId),
      categoryId: applyTemplate(cart.categoryId),
      outcue: cart.outcue,
      startDate: cart.startDate ? applyTemplate(cart.startDate) : "",
      endDate: cart.endDate ? applyTemplate(cart.endDate) : "",
    };
  } catch {
    return null;
  }
}
