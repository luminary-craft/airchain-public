/**
 * Shared types for the music library + PRO compliance reporting subsystem.
 *
 * The music library is a per-cart metadata mirror keyed by cartId, populated
 * from external scheduling systems (NaturalLog today; Radiologik / Apple Music
 * Smart Playlists planned). PRO reports join the existing air log against this
 * library to produce submission-ready filings.
 *
 * WHY a separate file: keeps PRO/library types isolated from the parser and
 * generator types in reportTypes.ts. Concerns split along the natural seam
 * (airing data vs. catalog data).
 */

/**
 * One row in the music_tracks table — per-cart catalog metadata. The cartId
 * is the join key against AirLogEntry.cartId.
 *
 * Optional fields are nullable in the DB; null means "not provided by the
 * importer" rather than "intentionally blank" (use empty-string for the
 * latter — though no current importer does).
 */
export interface MusicTrack {
  cartId: string;
  title: string | null;
  artist: string | null;
  composer: string | null;
  publisher: string | null;
  /** International Standard Recording Code — required by SoundExchange */
  isrc: string | null;
  /** International Standard Musical Work Code — preferred by ASCAP/BMI/SESAC */
  iswc: string | null;
  album: string | null;
  /** Marketing / record label */
  label: string | null;
  durationSeconds: number | null;
  /**
   * Free-form, comma-separated PRO list ("ASCAP", "BMI,SoundExchange").
   * Free-form so adding a new PRO does not require a schema change.
   */
  licenseSource: string | null;
  /** Audit/notes column the importer can fill from extra source columns. */
  notes: string | null;
  importedAt: string;
  /** Filename or human label of the import that produced this row. */
  source: string | null;
}

/**
 * Canonical schema fields a CSV importer can map to. Anything outside this
 * set is dropped (or rolled into `notes` if the user opts in).
 */
export type MusicLibrarySchemaField =
  | "cartId"
  | "title"
  | "artist"
  | "composer"
  | "publisher"
  | "isrc"
  | "iswc"
  | "album"
  | "label"
  | "durationSeconds"
  | "licenseSource";

/**
 * Saved CSV column mapping. After the user maps an unknown export once,
 * subsequent imports of the same shape (matched by header signature) reuse
 * the mapping automatically.
 */
export interface MusicImportMapping {
  id: number;
  /** Operator-friendly label, e.g. "NaturalLog Library Export". */
  name: string;
  /** Originating system label — "NaturalLog", "Radiologik", "custom". */
  sourceSystem: string | null;
  /** Hash of the normalized CSV header row (used to auto-pick on re-import). */
  headerSignature: string;
  /** Source column name → schema field. */
  columnMap: Record<string, MusicLibrarySchemaField>;
  /** True for built-in presets shipped with the app. */
  isDefault: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

/** Result envelope for a single import run. */
export interface MusicImportResult {
  rowsRead: number;
  rowsImported: number;
  rowsSkipped: number;
  warnings: string[];
  /** Mapping used for this import — useful for the post-import confirmation UI. */
  mapping: MusicImportMapping;
}

/**
 * Inspection result for phase 1 of the importer — the renderer uses this to
 * drive the column-mapping UI before the user confirms the import.
 */
export interface MusicCsvInspection {
  filePath: string;
  filename: string;
  header: string[];
  /** First few rows so the renderer can show a preview. */
  sampleRows: Array<Record<string, string | null>>;
  totalRows: number;
  /** Either the saved mapping that matches this header, OR null. */
  matchedMapping: MusicImportMapping | null;
  /** Heuristic suggestion when no saved mapping matches. */
  suggestedColumnMap: Record<string, MusicLibrarySchemaField>;
  /** Header signature so the renderer can echo it back on save. */
  headerSignature: string;
  /** Parser warnings (malformed rows, etc.). */
  parserWarnings: string[];
}

/** Phase 2 import request — sent from the renderer after the user confirms mapping. */
export interface MusicImportRequest {
  filePath: string;
  /** Source column → schema field. Empty string = "ignore this column". */
  columnMap: Record<string, MusicLibrarySchemaField | "">;
  /**
   * If true, save this mapping (or update an existing match) so future
   * imports of the same shape skip the mapping step.
   */
  saveMapping?: {
    name: string;
    sourceSystem: string | null;
  };
}
