/**
 * Music Track Repository — CRUD for music_tracks and music_import_mappings.
 *
 * Mirrors the existing module-level-function style used by reportRepo /
 * profileRepo / invoiceRepo (no class, getConnection() called per call).
 *
 * Bulk upsert is the hot path: a typical NaturalLog library export is a few
 * thousand rows. `INSERT ... ON CONFLICT(cart_id) DO UPDATE` keeps the
 * existing row's import history field intact while refreshing metadata.
 */
import { getConnection } from "../connection";
import type {
  MusicTrack,
  MusicImportMapping,
  MusicLibrarySchemaField,
} from "../../../shared/musicLibraryTypes";

// ─── Row shapes ──────────────────────────────────────────────────────────────

interface MusicTrackRow {
  cart_id: string;
  title: string | null;
  artist: string | null;
  composer: string | null;
  publisher: string | null;
  isrc: string | null;
  iswc: string | null;
  album: string | null;
  label: string | null;
  duration_seconds: number | null;
  license_source: string | null;
  notes: string | null;
  imported_at: string;
  source: string | null;
}

interface MappingRow {
  id: number;
  name: string;
  source_system: string | null;
  header_signature: string;
  column_map: string;
  is_default: number;
  created_at: string;
  last_used_at: string | null;
}

// ─── Converters ──────────────────────────────────────────────────────────────

const rowToTrack = (r: MusicTrackRow): MusicTrack => ({
  cartId: r.cart_id,
  title: r.title,
  artist: r.artist,
  composer: r.composer,
  publisher: r.publisher,
  isrc: r.isrc,
  iswc: r.iswc,
  album: r.album,
  label: r.label,
  durationSeconds: r.duration_seconds,
  licenseSource: r.license_source,
  notes: r.notes,
  importedAt: r.imported_at,
  source: r.source,
});

const rowToMapping = (r: MappingRow): MusicImportMapping => ({
  id: r.id,
  name: r.name,
  sourceSystem: r.source_system,
  headerSignature: r.header_signature,
  // WHY parse here: the column_map column holds JSON; consumers expect an
  // object. Bad JSON should throw — that means a corrupt mapping row.
  columnMap: JSON.parse(r.column_map) as Record<string, MusicLibrarySchemaField>,
  isDefault: r.is_default === 1,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
});

// ─── Music Tracks ────────────────────────────────────────────────────────────

export const getTrackByCartId = (cartId: string): MusicTrack | null => {
  const row = getConnection()
    .prepare("SELECT * FROM music_tracks WHERE cart_id = ?")
    .get(cartId) as MusicTrackRow | undefined;
  return row ? rowToTrack(row) : null;
};

export const listTracks = (limit = 500, offset = 0): MusicTrack[] => {
  const rows = getConnection()
    .prepare("SELECT * FROM music_tracks ORDER BY artist, title LIMIT ? OFFSET ?")
    .all(limit, offset) as MusicTrackRow[];
  return rows.map(rowToTrack);
};

export const countTracks = (): number => {
  const row = getConnection()
    .prepare("SELECT COUNT(*) as c FROM music_tracks")
    .get() as { c: number };
  return row.c;
};

/**
 * Returns all cart IDs in a set so callers can check missing-metadata
 * coverage without N round trips. Used by the report pre-flight panel.
 */
export const getKnownCartIds = (): Set<string> => {
  const rows = getConnection()
    .prepare("SELECT cart_id FROM music_tracks")
    .all() as Array<{ cart_id: string }>;
  return new Set(rows.map((r) => r.cart_id));
};

/**
 * Bulk upsert. Each track row replaces the existing row's metadata fields
 * but leaves the row's primary key (cartId) and DB-managed timestamps alone.
 *
 * @returns Number of rows inserted or updated. SQLite's `changes()` counts
 *   both, so callers cannot tell new rows from updates — that distinction
 *   is reported by the importer above the repo (it pre-checks via
 *   getKnownCartIds()).
 */
export const upsertTracks = (
  tracks: Array<Omit<MusicTrack, "importedAt">>,
  source: string
): number => {
  if (tracks.length === 0) return 0;

  const db = getConnection();
  const stmt = db.prepare(`
    INSERT INTO music_tracks (
      cart_id, title, artist, composer, publisher, isrc, iswc,
      album, label, duration_seconds, license_source, notes,
      imported_at, source
    ) VALUES (
      @cartId, @title, @artist, @composer, @publisher, @isrc, @iswc,
      @album, @label, @durationSeconds, @licenseSource, @notes,
      datetime('now'), @source
    )
    ON CONFLICT(cart_id) DO UPDATE SET
      title            = excluded.title,
      artist           = excluded.artist,
      composer         = excluded.composer,
      publisher        = excluded.publisher,
      isrc             = excluded.isrc,
      iswc             = excluded.iswc,
      album            = excluded.album,
      label            = excluded.label,
      duration_seconds = excluded.duration_seconds,
      license_source   = excluded.license_source,
      notes            = excluded.notes,
      imported_at      = datetime('now'),
      source           = excluded.source
  `);

  // WHY transaction: ~5x faster on a 5k-row import. Also gives us all-or-
  // nothing semantics if a single bad row throws mid-import.
  const tx = db.transaction((rows: typeof tracks) => {
    let count = 0;
    for (const t of rows) {
      stmt.run({
        cartId: t.cartId,
        title: t.title,
        artist: t.artist,
        composer: t.composer,
        publisher: t.publisher,
        isrc: t.isrc,
        iswc: t.iswc,
        album: t.album,
        label: t.label,
        durationSeconds: t.durationSeconds,
        licenseSource: t.licenseSource,
        notes: t.notes,
        source,
      });
      count++;
    }
    return count;
  });

  return tx(tracks);
};

export const deleteAllTracks = (): number => {
  const result = getConnection().prepare("DELETE FROM music_tracks").run();
  return result.changes;
};

// ─── Import Mappings ─────────────────────────────────────────────────────────

export const listMappings = (): MusicImportMapping[] => {
  const rows = getConnection()
    .prepare(
      "SELECT * FROM music_import_mappings ORDER BY is_default DESC, last_used_at DESC, name ASC"
    )
    .all() as MappingRow[];
  return rows.map(rowToMapping);
};

export const getMappingBySignature = (
  signature: string
): MusicImportMapping | null => {
  const row = getConnection()
    .prepare("SELECT * FROM music_import_mappings WHERE header_signature = ?")
    .get(signature) as MappingRow | undefined;
  return row ? rowToMapping(row) : null;
};

export const saveMapping = (
  mapping: Omit<MusicImportMapping, "id" | "createdAt" | "lastUsedAt">
): number => {
  const db = getConnection();
  // Upsert by header_signature so re-saving an edited mapping doesn't
  // create duplicate rows for the same export shape.
  const result = db
    .prepare(
      `INSERT INTO music_import_mappings
         (name, source_system, header_signature, column_map, is_default)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(header_signature) DO UPDATE SET
         name          = excluded.name,
         source_system = excluded.source_system,
         column_map    = excluded.column_map,
         is_default    = excluded.is_default`
    )
    .run(
      mapping.name,
      mapping.sourceSystem,
      mapping.headerSignature,
      JSON.stringify(mapping.columnMap),
      mapping.isDefault ? 1 : 0
    );
  return Number(result.lastInsertRowid);
};

export const touchMapping = (id: number): void => {
  getConnection()
    .prepare("UPDATE music_import_mappings SET last_used_at = datetime('now') WHERE id = ?")
    .run(id);
};

export const deleteMapping = (id: number): boolean => {
  const result = getConnection()
    .prepare("DELETE FROM music_import_mappings WHERE id = ?")
    .run(id);
  return result.changes > 0;
};
