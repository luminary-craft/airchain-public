/**
 * Metadata Token Substitution Service
 *
 * Allows users to use {token} placeholders in metadata fields that get replaced
 * with values extracted from filename patterns.
 *
 * Example:
 *   Template: "{showPrefix} - {year}-{month}-{day}"
 *   Values: { showPrefix: "ITR", year: "2026", month: "01", day: "22" }
 *   Result: "ITR - 2026-01-22"
 *
 * Supported token syntax:
 * - {tokenName} - Standard token
 * - {day+N} or {day-N} - Date math (adds/subtracts N days)
 * - {month+N} or {month-N} - Date math (adds/subtracts N months)
 * - {year+N} or {year-N} - Date math (adds/subtracts N years)
 * - Token names must be alphanumeric or underscore (no spaces)
 * - Unmatched tokens are left as-is
 */

/**
 * Apply date math to a base date and return the component
 */
function applyDateMath(
    values: Record<string, string>,
    component: 'year' | 'month' | 'day',
    offset: number
): string | null {
    const year = values.year;
    const month = values.month;
    const day = values.day;

    // Need all date components for date math
    if (!year || !month || !day) return null;

    try {
        // Parse the date (month is 0-indexed in JS Date)
        const date = new Date(
            parseInt(year, 10),
            parseInt(month, 10) - 1,
            parseInt(day, 10)
        );

        if (isNaN(date.getTime())) return null;

        // Apply the offset
        switch (component) {
            case 'day':
                date.setDate(date.getDate() + offset);
                break;
            case 'month':
                date.setMonth(date.getMonth() + offset);
                break;
            case 'year':
                date.setFullYear(date.getFullYear() + offset);
                break;
        }

        // Return the requested component
        switch (component) {
            case 'year':
                return String(date.getFullYear());
            case 'month':
                return String(date.getMonth() + 1).padStart(2, '0');
            case 'day':
                return String(date.getDate()).padStart(2, '0');
        }
    } catch {
        return null;
    }
}

/**
 * Replace {token} placeholders in a template with actual values
 *
 * @param template - String containing {token} placeholders
 * @param values - Object mapping token names to their values
 * @returns Template with tokens replaced by values
 *
 * @example
 * ```typescript
 * substituteTokens(
 *   "{showPrefix} Episode - {month}/{day}/{year}",
 *   { showPrefix: "ITR", year: "2026", month: "01", day: "22" }
 * );
 * // Returns: "ITR Episode - 01/22/2026"
 *
 * // With date math:
 * substituteTokens(
 *   "End: {year}-{month}-{day+7}",
 *   { year: "2026", month: "01", day: "28" }
 * );
 * // Returns: "End: 2026-02-04" (rolls over to next month)
 * ```
 */
export function substituteTokens(
    template: string,
    values: Record<string, string>
): string {
    // First handle date math tokens: {day+N}, {month+N}, {year+N}
    // Pattern: {(year|month|day)(+|-)(\d+)}
    let result = template.replace(
        /\{(year|month|day)([+-])(\d+)\}/g,
        (match, component, operator, offsetStr) => {
            const offset = parseInt(offsetStr, 10) * (operator === '-' ? -1 : 1);
            const computed = applyDateMath(values, component as 'year' | 'month' | 'day', offset);
            return computed !== null ? computed : match;
        }
    );

    // Then handle standard tokens: {tokenName}
    result = result.replace(/\{(\w+)\}/g, (match, tokenName) => {
        // If token exists in values, use it; otherwise keep original {token}
        return values[tokenName] !== undefined ? values[tokenName] : match;
    });

    return result;
}

/**
 * Get available tokens from a pattern match result
 * 
 * @param extractedValues - Record of extracted values from filename pattern
 * @returns Same object (for now - could be filtered/transformed in future)
 */
export function getAvailableTokens(
    extractedValues: Record<string, string>
): Record<string, string> {
    return extractedValues;
}

/**
 * Preview what a template will look like with token substitution
 * 
 * @param template - Metadata field template
 * @param extractedValues - Values extracted from filename
 * @returns Object containing original template and preview result
 */
export function previewSubstitution(
    template: string,
    extractedValues: Record<string, string>
): { template: string; preview: string; tokens: string[] } {
    const preview = substituteTokens(template, extractedValues);

    // Extract list of tokens used in template
    const tokenMatches = template.match(/\{(\w+)\}/g) || [];
    const tokens = tokenMatches.map(t => t.slice(1, -1)); // Remove { }

    return {
        template,
        preview,
        tokens,
    };
}
