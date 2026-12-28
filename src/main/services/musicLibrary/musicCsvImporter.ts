/**
 * Music CSV Importer — orchestrates parse → map → upsert.
 *
 * Two-phase API for the renderer:
 *
 *   1. inspectCsv(filePath) → returns headers, sample rows, and either
 *      the matched saved mapping OR a suggested column map. Renderer
 *      shows the mapping UI if no exact match is on file.
 *
 *   2. importCsv(filePath, mapping) → applies the mapping, runs the
 *      bulk upsert, persists/touches the mapping for next time.
 *
 * WHY two phases instead of one: the user must confirm column mapping
 * for unknown formats. A single-phase importer would force us to decide
 * between guessing (and silently corrupting) or failing on first import.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import {
  parseCsv,
  computeHeaderSignature,
  type ParsedCsv,
} from "./csvUtils";
import { suggestColumnMap, buildPresetMappings } from "./mappingPresets";
import {
  getMappingBySignature,
  saveMapping,
  touchMapping,
  upsertTracks,
  listMappings,
} from "../../database/repositories/musicTrackRepo";
import type {
  MusicCsvInspection,
  MusicImportMapping,
  MusicImportRequest,
  MusicImportResult,
  MusicLibrarySchemaField,
  MusicTrack,
} from "../../../shared/musicLibraryTypes";

/**
 * Re-export the shared inspection / request types under their original local
 * names so callers (IPC handlers, tests) that already import from this module
 * keep working. The types themselves live in shared/ so the preload layer can
 * type the IPC payloads without depending on main-process modules.
 */
export type CsvInspection = MusicCsvInspection;
export type ImportRequest = MusicImportRequest;

/**
 * Phase 1: read + parse a CSV without writing anything to the DB.
 * The renderer uses this to drive the column-mapping UI.
 */
export const inspectCsv = (filePath: string): CsvInspection => {
  ensurePresetsSeeded();

  const text = fs.readFileSync(filePath, "utf8");
  const parsed = parseCsv(text);
  const sig = computeHeaderSignature(parsed.header);
  const matched = getMappingBySignature(sig);
  const suggestion = matched ? matched.columnMap : suggestColumnMap(parsed.header);

  return {
    filePath,
    filename: path.basename(filePath),
    header: parsed.header,
    sampleRows: parsed.rows.slice(0, 5),
    totalRows: parsed.rows.length,
    matchedMapping: matched,
    suggestedColumnMap: suggestion,
    headerSignature: sig,
    parserWarnings: parsed.warnings,
  };
};

/**
 * Phase 2: apply the user-confirmed mapping and bulk-upsert into the
 * music_tracks table.
 */
export const importCsv = (req: ImportRequest): MusicImportResult => {
  const text = fs.readFileSync(req.filePath, "utf8");
  const parsed = parseCsv(text);
  const sig = computeHeaderSignature(parsed.header);

  const cleanMap: Record<string, MusicLibrarySchemaField> = {};
  for (const [src, dst] of Object.entries(req.columnMap)) {
    if (dst) cleanMap[src] = dst;
  }
  if (!Object.values(cleanMap).includes("cartId")) {
    return {
      rowsRead: parsed.rows.length,
      rowsImported: 0,
      rowsSkipped: parsed.rows.length,
      warnings: ['Mapping is missing the required "cartId" field — nothing imported.'],
      mapping: ephemeralMapping(req, cleanMap, sig),
    };
  }

  const tracks: Array<Omit<MusicTrack, "importedAt">> = [];
  const warnings: string[] = [...parsed.warnings];
  let skipped = 0;

  for (const [i, row] of parsed.rows.entries()) {
    const t = applyMapping(row, cleanMap);
    if (!t.cartId) {
      skipped++;
      if (warnings.length < 50) {
        warnings.push(`Row ${i + 2}: missing cartId, skipped`);
      }
      continue;
    }
    tracks.push(t);
  }

  const sourceLabel = path.basename(req.filePath);
  const importedCount = tracks.length > 0 ? upsertTracks(tracks, sourceLabel) : 0;

  // Persist the mapping (or refresh last_used_at on the existing one).
  let mapping: MusicImportMapping;
  const existing = getMappingBySignature(sig);
  if (req.saveMapping && !existing) {
    saveMapping({
      name: req.saveMapping.name,
      sourceSystem: req.saveMapping.sourceSystem,
      headerSignature: sig,
      columnMap: cleanMap,
      isDefault: false,
    });
    mapping = getMappingBySignature(sig)!;
  } else if (existing) {
    touchMapping(existing.id);
    mapping = existing;
  } else {
    mapping = ephemeralMapping(req, cleanMap, sig);
  }

  return {
    rowsRead: parsed.rows.length,
    rowsImported: importedCount,
    rowsSkipped: skipped,
    warnings,
    mapping,
  };
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Convert one CSV row into the canonical MusicTrack shape. Missing fields
 * become null; durationSeconds is parsed from `MM:SS` / `H:MM:SS` / a raw
 * integer string.
 */
const applyMapping = (
  row: Record<string, string | null>,
  map: Record<string, MusicLibrarySchemaField>
): Omit<MusicTrack, "importedAt"> => {
  const out: Omit<MusicTrack, "importedAt"> = {
    cartId: "",
    title: null,
    artist: null,
    composer: null,
    publisher: null,
    isrc: null,
    iswc: null,
    album: null,
    label: null,
    durationSeconds: null,
    licenseSource: null,
    notes: null,
    source: null,
  };

  for (const [src, dst] of Object.entries(map)) {
    const v = row[src];
    if (v === undefined || v === null) continue;

    if (dst === "durationSeconds") {
      out.durationSeconds = parseDuration(v);
    } else if (dst === "cartId") {
      out.cartId = v.trim();
    } else {
      // All other fields are text — narrowed to the right key here.
      (out as Record<string, unknown>)[dst] = v;
    }
  }

  return out;
};

/**
 * Parse common duration formats: "MM:SS", "H:MM:SS", "HH:MM:SS", or a
 * bare integer (seconds). Returns null on unparseable input rather than
 * 0 — 0 would silently corrupt royalty calculations.
 */
const parseDuration = (raw: string): number | null => {
  const t = raw.trim();
  if (!t) return null;

  if (/^\d+$/.test(t)) return parseInt(t, 10);

  const parts = t.split(":");
  if (parts.length === 2) {
    const m = parseInt(parts[0], 10);
    const s = parseInt(parts[1], 10);
    if (isFinite(m) && isFinite(s)) return m * 60 + s;
  }
  if (parts.length === 3) {
    const h = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    const s = parseInt(parts[2], 10);
    if (isFinite(h) && isFinite(m) && isFinite(s)) return h * 3600 + m * 60 + s;
  }
  return null;
};

/**
 * Build a non-persisted MusicImportMapping for response shaping when we
 * decided not to save (or could not save) the mapping for this run.
 */
const ephemeralMapping = (
  req: ImportRequest,
  columnMap: Record<string, MusicLibrarySchemaField>,
  signature: string
): MusicImportMapping => ({
  id: -1,
  name: req.saveMapping?.name ?? "Ad-hoc",
  sourceSystem: req.saveMapping?.sourceSystem ?? null,
  headerSignature: signature,
  columnMap,
  isDefault: false,
  createdAt: new Date().toISOString(),
  lastUsedAt: null,
});

/**
 * Seed built-in presets the first time we observe an empty mappings table.
 * Idempotent — uses INSERT ... ON CONFLICT(header_signature) so re-runs
 * across versions update preset definitions in-place.
 */
let presetsSeeded = false;
const ensurePresetsSeeded = (): void => {
  if (presetsSeeded) return;
  const existing = listMappings();
  // Always upsert so preset edits in code propagate to existing installs;
  // user-saved mappings (with different signatures) are untouched.
  for (const preset of buildPresetMappings()) {
    const onDisk = existing.find((m) => m.headerSignature === preset.headerSignature);
    if (!onDisk) {
      saveMapping(preset);
    }
  }
  presetsSeeded = true;
};

// Re-export for test harnesses.
export { parseCsv } from "./csvUtils";
export type { ParsedCsv };
