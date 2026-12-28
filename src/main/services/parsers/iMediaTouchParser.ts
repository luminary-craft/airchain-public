/**
 * iMediaTouch .OUT file parser.
 *
 * Parses binary dBase/FoxPro-variant files produced by iMediaTouch OnAir.
 * File structure (reverse-engineered from sample logs):
 *   - Header: 258 bytes (non-standard dBase header)
 *   - Field descriptors: 44 fields x 28 bytes each, starting at offset 258
 *   - Data start: offset 1490 (258 + 44*28 = 1490)
 *   - Record size: 292 bytes (1 deleted-flag byte + 291 field data bytes)
 *   - Text encoding: latin1/CP1252, fields are space/null padded
 *
 * WHY hardcoded offsets: The header is a non-standard dBase variant. Field
 * descriptors use 28-byte entries (not standard 32), and the version byte
 * (0xED) doesn't match any known dBase version. The field lengths in byte 12
 * of each descriptor are reliable, so we compute cumulative offsets from them.
 */
import fs from "node:fs";
import path from "node:path";
import type {
  AirLogEntry,
  ParseResult,
  AutomationLogParser,
} from "../../../shared/reportTypes";

/** Byte offset and length for a field we want to extract from each record. */
interface FieldDef {
  name: string;
  /** Offset within the 292-byte record (includes the 1-byte deletion flag at 0) */
  offset: number;
  length: number;
}

/**
 * Header size (258) + 44 descriptors * 28 bytes each = 1490.
 * Data records begin immediately after the descriptor area.
 */
const DATA_START_OFFSET = 1490;

/** Each record is 1 deletion-flag byte + 291 field-data bytes = 292. */
const RECORD_SIZE = 292;

/**
 * Minimum valid file size — must contain at least the full header/descriptor
 * area. A file with 0 records is valid (empty log) but still needs the header.
 */
const MIN_FILE_SIZE = DATA_START_OFFSET;

/**
 * Number of field descriptors in the header.
 * Each descriptor is 28 bytes, starting at offset 258.
 */
const DESCRIPTOR_COUNT = 44;
const DESCRIPTOR_SIZE = 28;
const DESCRIPTOR_START = 258;

export class IMediaTouchParser implements AutomationLogParser {
  readonly systemName = "iMediaTouch";
  readonly fileExtensions = [".OUT"];

  /**
   * Field layout extracted at construction time.
   * WHY a method: Keeps the 44-field list readable and computes offsets once.
   */
  private readonly fields: FieldDef[] = IMediaTouchParser.buildFieldLayout();

  /**
   * Builds the field layout from the known 44-field structure.
   *
   * The 44 fields, in order, with their byte lengths (from descriptor byte 12).
   * We accumulate offsets (starting at 1 to account for the deletion-flag byte)
   * and keep only the fields we actually need to extract.
   *
   * WHY we list all 44 fields: Even though we only extract 9, every field's
   * length contributes to the cumulative offset of subsequent fields. Omitting
   * a field would misalign everything after it.
   */
  private static buildFieldLayout(): FieldDef[] {
    // Full ordered field list with lengths from descriptor analysis
    const allFields: Array<[name: string, length: number]> = [
      ["SEQ_NUM", 10],
      ["CONTRACT", 10],
      ["DESCRIPTIO", 34],
      ["SCHED_DUR", 6],
      ["SCHED_TIME", 9],
      ["ID", 7],
      ["TAG", 9],
      ["SOURCE", 4],
      ["CTYPE", 4],
      ["SYNC_2_TIM", 1],
      ["FILL_SRCE", 1],
      ["STAT", 1],
      ["SRC_CART", 1],
      ["TRAY", 1],
      ["CPY_TYPE", 1],
      ["CPY_DIRNUM", 2],
      ["CPY_CUE", 1],
      ["FADED", 1],
      ["ATTN", 2],
      ["GOAL", 2],
      ["ADDR", 1],
      ["STRT_LEVL", 1],
      ["STRT_DUR", 2],
      ["END_LEVL", 1],
      ["END_DUR", 2],
      ["CUED", 2],
      ["SECS", 1],
      ["MINS", 1],
      ["RUN_DATE", 8],
      ["RUN_TIME", 8],
      ["RUN_DUR", 8],
      ["FNAME", 13],
      ["UID", 4],
      ["BUFFERID", 4],
      ["BUFFERPOS", 4],
      ["OUTFLAGS", 4],
      ["TITLE", 32],
      ["ARTIST", 32],
      ["AUDTIMEPNT", 32],
      ["AUDVOLPNT", 8],
      ["EOMTIMEMS", 4],
      ["STOPTIMEMS", 4],
      ["BREAKID", 4],
      ["BREAKDUR", 4],
    ];

    // Fields we extract for AirLogEntry
    const extractNames = new Set([
      "ID",
      "TITLE",
      "ARTIST",
      "CTYPE",
      "SCHED_TIME",
      "SCHED_DUR",
      "RUN_DATE",
      "RUN_TIME",
      "RUN_DUR",
    ]);

    const result: FieldDef[] = [];
    // Start at 1 to skip the deletion-flag byte at record offset 0
    let offset = 1;

    for (const [name, length] of allFields) {
      if (extractNames.has(name)) {
        result.push({ name, offset, length });
      }
      offset += length;
    }

    return result;
  }

  /**
   * Derives YYYY-MM-DD date from an iMediaTouch filename.
   * Filename format: YYMMDD.OUT (e.g. "260102.OUT" -> "2026-01-02")
   */
  parseDateFromFilename(filename: string): string | null {
    const base = path.basename(filename, path.extname(filename));
    const match = base.match(/^(\d{2})(\d{2})(\d{2})$/);
    if (!match) return null;

    const [, yy, mm, dd] = match;
    const year = 2000 + parseInt(yy, 10);
    return `${year}-${mm}-${dd}`;
  }

  /**
   * Reads field descriptors from the file header to dynamically determine
   * field offsets. Falls back to hardcoded layout if header is unreadable.
   *
   * WHY: Different iMediaTouch versions may reorder or resize fields.
   * Reading the actual descriptors makes the parser resilient to minor
   * format variations.
   */
  private readFieldsFromHeader(buffer: Buffer): FieldDef[] | null {
    // Verify there's enough space for all descriptors
    const requiredSize = DESCRIPTOR_START + DESCRIPTOR_COUNT * DESCRIPTOR_SIZE;
    if (buffer.length < requiredSize) return null;

    const extractNames = new Set([
      "ID",
      "TITLE",
      "ARTIST",
      "CTYPE",
      "SCHED_TIME",
      "SCHED_DUR",
      "RUN_DATE",
      "RUN_TIME",
      "RUN_DUR",
    ]);

    const result: FieldDef[] = [];
    // Offset 1 accounts for the deletion-flag byte at position 0 of each record
    let offset = 1;

    for (let i = 0; i < DESCRIPTOR_COUNT; i++) {
      const descOff = DESCRIPTOR_START + i * DESCRIPTOR_SIZE;
      const name = buffer
        .subarray(descOff, descOff + 11)
        .toString("latin1")
        .replace(/\x00/g, "")
        .trim();
      const length = buffer[descOff + 12];

      // Sanity check: field length should be between 1 and 64
      if (length < 1 || length > 64) return null;

      if (extractNames.has(name)) {
        result.push({ name, offset, length });
      }
      offset += length;
    }

    // Verify total record size matches expectation
    if (offset !== RECORD_SIZE) return null;

    // Verify we found all expected fields
    if (result.length !== extractNames.size) return null;

    return result;
  }

  /**
   * Parses a single .OUT file and returns all valid log entries.
   *
   * @param filePath - Absolute path to the .OUT file
   * @param date - YYYY-MM-DD date derived from filename (fallback for airDate)
   */
  parseFile(filePath: string, date: string): ParseResult {
    const warnings: string[] = [];
    const filename = path.basename(filePath);

    // File-level validation
    let stat: fs.Stats;
    try {
      stat = fs.statSync(filePath);
    } catch (err) {
      return {
        entries: [],
        warnings: [`Cannot read file "${filename}": ${err}`],
      };
    }

    if (stat.size < MIN_FILE_SIZE) {
      return {
        entries: [],
        warnings: [
          `File "${filename}" too small (${stat.size} bytes, need >= ${MIN_FILE_SIZE})`,
        ],
      };
    }

    const buffer = fs.readFileSync(filePath);
    const recordCount = Math.floor(
      (buffer.length - DATA_START_OFFSET) / RECORD_SIZE
    );

    if (recordCount <= 0) {
      return {
        entries: [],
        warnings: [`File "${filename}" has no records`],
      };
    }

    // Try dynamic field offsets from header first, fall back to hardcoded layout
    const fieldLayout = this.readFieldsFromHeader(buffer) ?? this.fields;

    const entries: AirLogEntry[] = [];
    let skippedCount = 0;

    for (let i = 0; i < recordCount; i++) {
      const recordStart = DATA_START_OFFSET + i * RECORD_SIZE;

      // First byte is the deletion flag: 0x2A ('*') = deleted record
      if (buffer[recordStart] === 0x2a) continue;

      // Extract fields from the record
      const raw: Record<string, string> = {};
      for (const field of fieldLayout) {
        const start = recordStart + field.offset;
        raw[field.name] = buffer
          .subarray(start, start + field.length)
          .toString("latin1")
          .replace(/[\x00\s]+$/, "")
          .trim();
      }

      // Parse airDate from RUN_DATE (YYMMDD), fall back to filename date
      let airDate = date;
      const runDate = raw.RUN_DATE;
      if (runDate && runDate.length >= 6) {
        const parsed = this.parseRunDate(runDate);
        if (parsed) {
          airDate = parsed;
        } else {
          skippedCount++;
          continue;
        }
      }

      // Skip records with no usable time information
      const actualTime = this.normalizeTime(raw.RUN_TIME);
      const scheduledTime = this.normalizeTime(raw.SCHED_TIME);
      if (!actualTime && !scheduledTime) {
        skippedCount++;
        continue;
      }

      entries.push({
        cartId: raw.ID || "",
        title: raw.TITLE || "",
        artist: raw.ARTIST || "",
        category: raw.CTYPE || "",
        airDate,
        scheduledTime: scheduledTime || "",
        actualTime: actualTime || "",
        scheduledDuration: this.parseDuration(raw.SCHED_DUR),
        actualDuration: this.parseDuration(raw.RUN_DUR),
        sourceFile: filename,
      });
    }

    if (skippedCount > 0) {
      warnings.push(
        `Skipped ${skippedCount} record(s) with unparseable date/time in "${filename}"`
      );
    }

    console.log(
      `[iMediaTouchParser] Parsed "${filename}": ${entries.length} entries, ${skippedCount} skipped`
    );

    return { entries, warnings };
  }

  /**
   * Parses RUN_DATE field (YYMMDD or YYYYMMDD) to YYYY-MM-DD.
   * Returns null if the date is invalid.
   */
  private parseRunDate(runDate: string): string | null {
    const cleaned = runDate.replace(/[/\-]/g, "");
    if (cleaned.length === 6) {
      const yy = parseInt(cleaned.substring(0, 2), 10);
      const mm = cleaned.substring(2, 4);
      const dd = cleaned.substring(4, 6);
      if (isNaN(yy)) return null;
      return `${2000 + yy}-${mm}-${dd}`;
    }
    if (cleaned.length === 8) {
      return `${cleaned.substring(0, 4)}-${cleaned.substring(4, 6)}-${cleaned.substring(6, 8)}`;
    }
    return null;
  }

  /**
   * Normalizes a time string to HH:MM:SS.
   * Handles "HH:MM:SS", " H:MM:SS" (space-padded), and empty strings.
   */
  private normalizeTime(time: string): string | null {
    if (!time || time.trim().length === 0) return null;
    const trimmed = time.trim();
    // Already HH:MM:SS
    if (/^\d{2}:\d{2}:\d{2}$/.test(trimmed)) return trimmed;
    // H:MM:SS (single digit hour)
    if (/^\d:\d{2}:\d{2}$/.test(trimmed)) return `0${trimmed}`;
    return trimmed;
  }

  /**
   * Parses a duration string to seconds.
   * Handles "MM:SS", "H:MM:SS" / "HH:MM:SS", and space-padded variants.
   */
  private parseDuration(dur: string): number {
    if (!dur || dur.trim().length === 0) return 0;
    const trimmed = dur.trim();
    const parts = trimmed.split(":");

    if (parts.length === 3) {
      // H:MM:SS or HH:MM:SS
      const h = parseInt(parts[0], 10) || 0;
      const m = parseInt(parts[1], 10) || 0;
      const s = parseInt(parts[2], 10) || 0;
      return h * 3600 + m * 60 + s;
    }
    if (parts.length === 2) {
      // MM:SS
      const m = parseInt(parts[0], 10) || 0;
      const s = parseInt(parts[1], 10) || 0;
      return m * 60 + s;
    }
    return 0;
  }
}
