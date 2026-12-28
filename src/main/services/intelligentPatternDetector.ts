/**
 * Intelligent Pattern Detection Service
 * 
 * Analyzes multiple filename samples to auto-detect patterns including:
 * - Show prefix/code (e.g., ITR, ABCMS, EVT)
 * - Date formats (YYYYMMDD, YYYY-MM-DD, MM-DD-YY, etc.)
 * - Separators (-, _, none)
 * - Extensions
 * 
 * Generates regex pattern with named capture groups and visual block representation.
 */
import type { PatternBlock } from "../../shared/types";

export interface DetectionResult {
    pattern: string;  // Regex with named groups
    blocks: PatternBlock[];  // Visual representation
    confidence: number;  // 0-1
    extractedGroups: Record<string, string>;  // From first sample
    dateFormat: string;  // Human-readable (e.g., "YYYYMMDD")
    showPrefixPattern: string;  // Regex for show prefix
}

interface DateMatch {
    format: string;  // YYYYMMDD, YYYY-MM-DD, etc.
    regex: string;  // Regex pattern
    position: number;  // Start position in filename
    length: number;
    year?: string;
    month?: string;
    day?: string;
}

/**
 * Comprehensive date format patterns
 */
const DATE_FORMATS: Array<{
    name: string;
    regex: RegExp;
    capturePattern: string;  // For final regex
    validator: (match: RegExpMatchArray) => boolean;
}> = [
        {
            name: 'YYYYMMDD',
            regex: /(\d{4})(\d{2})(\d{2})/,
            capturePattern: '(?<year>\\d{4})(?<month>\\d{2})(?<day>\\d{2})',
            validator: (m) => isValidDate(m[1], m[2], m[3]),
        },
        {
            name: 'YYYY-MM-DD',
            regex: /(\d{4})-(\d{2})-(\d{2})/,
            capturePattern: '(?<year>\\d{4})-(?<month>\\d{2})-(?<day>\\d{2})',
            validator: (m) => isValidDate(m[1], m[2], m[3]),
        },
        {
            name: 'MM-DD-YY',
            regex: /(\d{2})-(\d{2})-(\d{2})/,
            capturePattern: '(?<month>\\d{2})-(?<day>\\d{2})-(?<year>\\d{2})',
            validator: (m) => isValidDate('20' + m[3], m[1], m[2]),  // Assume 2000s
        },
        {
            name: 'MM_DD_YYYY',
            regex: /(\d{2})_(\d{2})_(\d{4})/,
            capturePattern: '(?<month>\\d{2})_(?<day>\\d{2})_(?<year>\\d{4})',
            validator: (m) => isValidDate(m[3], m[1], m[2]),
        },
        {
            name: 'YYMMDD',
            regex: /^([A-Z_]*)(\d{2})(\d{2})(\d{2})/,  // Underscores only in prefix, not dashes
            capturePattern: '(?<year>\\d{2})(?<month>\\d{2})(?<day>\\d{2})',
            validator: (m) => isValidDate('20' + m[2], m[3], m[4]),
        },
        {
            name: 'MMDDYY',
            regex: /(\d{2})(\d{2})(\d{2})(?![0-9])/,  // Not followed by more digits
            capturePattern: '(?<month>\\d{2})(?<day>\\d{2})(?<year>\\d{2})',
            validator: (m) => isValidDate('20' + m[3], m[1], m[2]),
        },
        {
            name: 'YY-MM-DD',
            regex: /(\d{2})-(\d{2})-(\d{2})/,
            capturePattern: '(?<year>\\d{2})-(?<month>\\d{2})-(?<day>\\d{2})',
            validator: (m) => isValidDate('20' + m[1], m[2], m[3]),
        },
        {
            name: 'MM-DD-YYYY',
            regex: /(\d{2})-(\d{2})-(\d{4})/,
            capturePattern: '(?<month>\\d{2})-(?<day>\\d{2})-(?<year>\\d{4})',
            validator: (m) => isValidDate(m[3], m[1], m[2]),
        },
    ];

/**
 * Validate date components
 */
function isValidDate(year: string, month: string, day: string): boolean {
    const y = parseInt(year, 10);
    const m = parseInt(month, 10);
    const d = parseInt(day, 10);

    if (m < 1 || m > 12) return false;
    if (d < 1 || d > 31) return false;
    if (y < 1900 || y > 2100) return false;

    return true;
}

/**
 * Find date pattern in a filename
 */
function findDatePattern(filename: string): DateMatch | null {
    // Remove extension first
    const baseName = filename.replace(/\.[a-zA-Z0-9]+$/, '');

    for (const format of DATE_FORMATS) {
        const match = baseName.match(format.regex);
        if (match && format.validator(match)) {
            return {
                format: format.name,
                regex: format.capturePattern,
                position: match.index || 0,
                length: match[0].length,
                year: match[1],
                month: match[2],
                day: match[3],
            };
        }
    }

    return null;
}

/**
 * Extract show prefix from filename
 * Show prefix is typically uppercase letters, may include numbers, at start or before/after date
 */
function extractShowPrefix(filename: string, dateMatch: DateMatch | null): string | null {
    const baseName = filename.replace(/\.[a-zA-Z0-9]+$/, '');

    if (!dateMatch) {
        // No date found, look for consistent letter prefix (mixed-case OK)
        const match = baseName.match(/^([A-Za-z]+)/);
        return match ? match[1] : null;
    }

    // Extract sections before and after date
    const beforeDate = baseName.substring(0, dateMatch.position);
    const afterDate = baseName.substring(dateMatch.position + dateMatch.length);

    // Try to find letter pattern in BEFORE section (prefix-first patterns).
    // WHY [A-Za-z]+: show names can be mixed-case (e.g. "OrbitDaily"),
    // not just all-uppercase codes like "ITR".
    const beforePatterns = [
        /([A-Za-z]+)\d*[-_]*$/,  // Letters at end of prefix section
        /^([A-Za-z]+)/,          // Letters at start
        /([A-Za-z]+)$/,          // Just letters
    ];

    for (const pattern of beforePatterns) {
        const match = beforeDate.match(pattern);
        if (match && match[1].length >= 2) {  // At least 2 letters
            return match[1];
        }
    }

    // Try to find letter pattern in AFTER section (date-first patterns)
    const afterPatterns = [
        /^[-_]?([A-Za-z]+)/,     // Letters after optional separator
        /([A-Za-z]+)$/,          // Letters at end
    ];

    for (const pattern of afterPatterns) {
        const match = afterDate.match(pattern);
        if (match && match[1].length >= 2) {  // At least 2 letters
            return match[1];
        }
    }

    return null;
}

/**
 * Analyze multiple samples to detect common pattern
 */
export function detectPattern(sampleFiles: string[]): DetectionResult {
    if (sampleFiles.length === 0) {
        throw new Error('No sample files provided');
    }

    // Analyze each file
    const analyses = sampleFiles.map((filename) => {
        const dateMatch = findDatePattern(filename);
        const showPrefix = extractShowPrefix(filename, dateMatch);
        const extension = filename.match(/\.([a-zA-Z0-9]+)$/)?.[1];

        return {
            filename,
            dateMatch,
            showPrefix,
            extension,
        };
    });

    // Find most common date format
    const dateFormats = analyses
        .filter((a) => a.dateMatch)
        .map((a) => a.dateMatch!.format);
    const commonDateFormat = mode(dateFormats);

    // Find most common show prefix
    const showPrefixes = analyses
        .filter((a) => a.showPrefix)
        .map((a) => a.showPrefix!);
    const commonShowPrefix = mode(showPrefixes);

    // Find most common extension
    const extensions = analyses
        .filter((a) => a.extension)
        .map((a) => a.extension!);
    const commonExtension = mode(extensions);

    // Calculate confidence based on consistency
    const dateConsistency = dateFormats.length > 0
        ? dateFormats.filter((f) => f === commonDateFormat).length / dateFormats.length
        : 0;
    const prefixConsistency = showPrefixes.length > 0
        ? showPrefixes.filter((p) => p === commonShowPrefix).length / showPrefixes.length
        : 0;
    const confidence = (dateConsistency + prefixConsistency) / 2;

    // Build pattern from first valid sample
    const firstValid = analyses.find((a) => a.dateMatch) || analyses[0];
    if (!firstValid || !firstValid.dateMatch) {
        throw new Error('Could not detect valid pattern from samples');
    }

    // Analyze structure of first valid sample
    const { filename, dateMatch, showPrefix, extension } = firstValid;
    const baseName = filename.replace(/\.[a-zA-Z0-9]+$/, '');

    // Determine structure by positions
    const blocks: PatternBlock[] = [];
    let pattern = '^';
    let blockId = 0;

    // Detect show prefix position and any separator before date
    const beforeDateSection = baseName.substring(0, dateMatch.position);
    const afterDateSection = baseName.substring(dateMatch.position + dateMatch.length);

    // ── Constant-prefix detection ──────────────────────────────────────────
    // WHY: When all sample files share the exact same before-date section
    // (e.g. "MTYX_MTP5_"), the prefix is a fixed literal — not a variable
    // capture group.  The old logic tried to decompose it into showPrefix +
    // separator via string.replace(), which mangled mixed-case/digit prefixes
    // (e.g. "MTYX_MTP5_" → "MTYX_5_" when extractShowPrefix found "MTP").
    //
    // Detecting constant sections from multiple samples is far more reliable
    // than guessing which substring is "the show prefix" from a single file.
    const allBeforeDateSections = analyses
        .filter((a) => a.dateMatch)
        .map((a) => a.filename.replace(/\.[a-zA-Z0-9]+$/, '').substring(0, a.dateMatch!.position));
    const allAfterDateSections = analyses
        .filter((a) => a.dateMatch)
        .map((a) => {
            const bn = a.filename.replace(/\.[a-zA-Z0-9]+$/, '');
            return bn.substring(a.dateMatch!.position + a.dateMatch!.length);
        });

    const beforeIsConstant =
        allBeforeDateSections.length > 1 &&
        allBeforeDateSections.every((s) => s === beforeDateSection);
    const afterIsConstant =
        allAfterDateSections.length > 1 &&
        allAfterDateSections.every((s) => s === afterDateSection);

    // ── Before-date section ────────────────────────────────────────────────
    if (beforeDateSection) {
        if (beforeIsConstant) {
            // All files share the same prefix — emit as literal text
            blocks.push({
                id: `block-${blockId++}`,
                type: 'showPrefix',
                value: beforeDateSection,
                position: blocks.length,
            });
            pattern += escapeRegex(beforeDateSection);
        } else if (showPrefix && beforeDateSection.includes(showPrefix)) {
            // Prefix varies across samples — use a capture group
            blocks.push({
                id: `block-${blockId++}`,
                type: 'showPrefix',
                value: showPrefix,
                position: blocks.length,
            });
            pattern += `(?<showPrefix>[A-Za-z]+)`;

            const separator = beforeDateSection.replace(showPrefix, '');
            if (separator && separator.match(/[-_]/)) {
                blocks.push({
                    id: `block-${blockId++}`,
                    type: 'separator',
                    value: separator,
                    position: blocks.length,
                });
                pattern += escapeRegex(separator);
            }
        } else {
            // No recognisable prefix — emit as literal
            blocks.push({
                id: `block-${blockId++}`,
                type: 'text',
                value: beforeDateSection,
                position: blocks.length,
            });
            pattern += escapeRegex(beforeDateSection);
        }
    }

    // ── Date block ─────────────────────────────────────────────────────────
    blocks.push({
        id: `block-${blockId++}`,
        type: 'date',
        format: dateMatch.format,
        position: blocks.length,
    });
    pattern += dateMatch.regex;

    // ── After-date section ─────────────────────────────────────────────────
    if (afterDateSection) {
        if (afterIsConstant) {
            // Constant across all samples — emit as literal
            blocks.push({
                id: `block-${blockId++}`,
                type: 'text',
                value: afterDateSection,
                position: blocks.length,
            });
            pattern += escapeRegex(afterDateSection);
        } else {
            // Variable — try to identify structure
            const afterSeparator = afterDateSection.match(/^[-_]/)?.[0];
            if (afterSeparator) {
                blocks.push({
                    id: `block-${blockId++}`,
                    type: 'separator',
                    value: afterSeparator,
                    position: blocks.length,
                });
                pattern += escapeRegex(afterSeparator);
            }

            const remainingText = afterDateSection.replace(/^[-_]/, '');
            if (remainingText) {
                const isShowPrefix = showPrefix && remainingText.includes(showPrefix);
                const blockType = isShowPrefix ? 'showPrefix' :
                    (/^[A-Za-z][A-Za-z0-9\s_-]*$/.test(remainingText) ? 'showName' : 'text');

                blocks.push({
                    id: `block-${blockId++}`,
                    type: blockType,
                    value: remainingText,
                    position: blocks.length,
                });

                if (blockType === 'showPrefix') {
                    pattern += `(?<showPrefix>[A-Za-z]+)`;
                } else if (blockType === 'showName') {
                    pattern += '(?<showName>[A-Za-z0-9\\s_-]+)';
                } else {
                    pattern += escapeRegex(remainingText);
                }
            }
        }
    }

    // Extension
    if (extension) {
        blocks.push({
            id: `block-${blockId++}`,
            type: 'extension',
            value: extension,
            position: blocks.length,
        });
        pattern += `\\.${escapeRegex(extension)}`;
    }

    pattern += '$';

    // Test pattern against first sample to extract groups
    const testMatch = filename.match(new RegExp(pattern));
    const extractedGroups: Record<string, string> = {};
    if (testMatch?.groups) {
        Object.assign(extractedGroups, testMatch.groups);
    }

    return {
        pattern,
        blocks,
        confidence,
        extractedGroups,
        dateFormat: commonDateFormat || 'Unknown',
        showPrefixPattern: commonShowPrefix || '',
    };
}

/**
 * Find most common value in array
 */
function mode<T>(arr: T[]): T | null {
    if (arr.length === 0) return null;

    const counts = new Map<T, number>();
    arr.forEach((item) => {
        counts.set(item, (counts.get(item) || 0) + 1);
    });

    let maxCount = 0;
    let modeValue: T | null = null;

    counts.forEach((count, value) => {
        if (count > maxCount) {
            maxCount = count;
            modeValue = value;
        }
    });

    return modeValue;
}

/**
 * Escape regex special characters
 */
function escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Test a pattern against a filename and extract values
 */
export function testPattern(
    pattern: string,
    filename: string
): { match: boolean; extracted: Record<string, string> } {
    try {
        const regex = new RegExp(pattern);
        const match = filename.match(regex);

        if (!match) {
            return { match: false, extracted: {} };
        }

        return {
            match: true,
            extracted: match.groups || {},
        };
    } catch (err) {
        return { match: false, extracted: {} };
    }
}
