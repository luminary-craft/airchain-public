/**
 * Minimal RFC 4180 CSV parser.
 *
 * WHY inline rather than a dependency: the project has no CSV dep today and
 * music library CSVs are well-formed exports from desktop scheduling tools.
 * This handles the realistic cases: quoted fields, embedded commas, escaped
 * quotes ("" inside a quoted field), and CRLF / LF line endings.
 *
 * NOT handled: non-comma delimiters (NaturalLog could plausibly emit
 * tab-separated). If we hit one in the wild, the importer can sniff
 * delimiter from the header line and pass it as a parameter — leaving
 * the option open by accepting `delimiter` here.
 */

export interface ParsedCsv {
  /** First row, treated as the header. */
  header: string[];
  /** Each row as { headerName: cellValue } — null when cell is empty. */
  rows: Array<Record<string, string | null>>;
  /** Errors that did not abort parsing (e.g. row with too few columns). */
  warnings: string[];
}

/**
 * Parse a CSV string. The first non-empty row is taken as the header.
 *
 * @param text       Raw file contents (already decoded as utf-8)
 * @param delimiter  Defaults to comma; tab and pipe are common alternatives.
 */
export const parseCsv = (text: string, delimiter = ","): ParsedCsv => {
  const warnings: string[] = [];
  const records = parseRecords(text, delimiter);

  if (records.length === 0) {
    return { header: [], rows: [], warnings: ["File is empty"] };
  }

  const header = records[0].map((h) => h.trim());
  const rows: Array<Record<string, string | null>> = [];

  for (let i = 1; i < records.length; i++) {
    const fields = records[i];
    if (fields.length === 1 && fields[0] === "") continue; // blank line
    if (fields.length !== header.length) {
      warnings.push(
        `Row ${i + 1}: expected ${header.length} columns, got ${fields.length}`
      );
      // Pad / truncate so the row still imports — better than silently dropping.
      while (fields.length < header.length) fields.push("");
    }
    const obj: Record<string, string | null> = {};
    for (let c = 0; c < header.length; c++) {
      const v = (fields[c] ?? "").trim();
      obj[header[c]] = v === "" ? null : v;
    }
    rows.push(obj);
  }

  return { header, rows, warnings };
};

/**
 * State-machine record reader. Walks the input character-by-character so
 * embedded delimiters / newlines inside quoted fields are handled
 * correctly. Returns one array of fields per record.
 */
const parseRecords = (text: string, delimiter: string): string[][] => {
  const records: string[][] = [];
  let cur: string[] = [];
  let buf = "";
  let inQuotes = false;
  let i = 0;

  // Strip UTF-8 BOM if present — Excel adds one to "Save as CSV" exports.
  if (text.charCodeAt(0) === 0xfeff) i = 1;

  while (i < text.length) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          buf += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      buf += ch;
      i++;
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      i++;
      continue;
    }

    if (ch === delimiter) {
      cur.push(buf);
      buf = "";
      i++;
      continue;
    }

    if (ch === "\r") {
      // CRLF: skip the LF too. Bare CR is treated as line break too.
      cur.push(buf);
      records.push(cur);
      cur = [];
      buf = "";
      i++;
      if (text[i] === "\n") i++;
      continue;
    }

    if (ch === "\n") {
      cur.push(buf);
      records.push(cur);
      cur = [];
      buf = "";
      i++;
      continue;
    }

    buf += ch;
    i++;
  }

  // Flush the last field/record (file may not end with a newline)
  if (buf.length > 0 || cur.length > 0) {
    cur.push(buf);
    records.push(cur);
  }

  return records;
};

/**
 * Compute a stable signature for a CSV header so we can recognize the same
 * export shape on re-import. Names are lower-cased and trimmed; column
 * order matters because some PRO CSVs depend on column order.
 */
export const computeHeaderSignature = (header: string[]): string => {
  const normalized = header.map((h) => h.toLowerCase().trim()).join("|");
  // sha256 lives in node's crypto; require lazily so renderer-side type
  // imports of this file (if any) don't fail.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- see WHY above
  const { createHash } = require("node:crypto");
  return createHash("sha256").update(normalized).digest("hex");
};
