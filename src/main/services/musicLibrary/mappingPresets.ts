/**
 * Built-in column-mapping presets for known scheduling systems.
 *
 * These are seeded into the music_import_mappings table on first run so a
 * user importing a known export shape skips the manual mapping step.
 *
 * Adding a new system: append a preset here. Header signature is computed
 * from the lowercase / trimmed header tokens — copy them verbatim from a
 * sample export.
 *
 * NaturalLog note (2026-04-19):
 *   Column names below are the SUSPECTED defaults pending confirmation
 *   from a real export. The mapping importer treats the preset as
 *   non-binding: if the headers match the signature, the preset is
 *   applied; otherwise the user maps interactively and we save *that*
 *   mapping. So even a wrong preset doesn't break first-time imports.
 */
import { computeHeaderSignature } from "./csvUtils";
import type {
  MusicImportMapping,
  MusicLibrarySchemaField,
} from "../../../shared/musicLibraryTypes";

export interface MappingPreset {
  name: string;
  sourceSystem: string;
  /** The columns the preset expects, in order. */
  headers: string[];
  /** Source column name → schema field. */
  columnMap: Record<string, MusicLibrarySchemaField>;
}

/**
 * Suggested guess for common NaturalLog music library export columns.
 * Will be refined once a real sample is available.
 */
const NATURAL_LOG_GUESS: MappingPreset = {
  name: "NaturalLog Music Library",
  sourceSystem: "NaturalLog",
  headers: [
    "Cart",
    "Title",
    "Artist",
    "Composer",
    "Publisher",
    "ISRC",
    "Album",
    "Label",
    "Length",
    "License",
  ],
  columnMap: {
    Cart: "cartId",
    Title: "title",
    Artist: "artist",
    Composer: "composer",
    Publisher: "publisher",
    ISRC: "isrc",
    Album: "album",
    Label: "label",
    Length: "durationSeconds",
    License: "licenseSource",
  },
};

export const BUILTIN_PRESETS: MappingPreset[] = [NATURAL_LOG_GUESS];

/**
 * Materialize each preset as a MusicImportMapping (without DB id) so the
 * caller can write them to the table.
 */
export const buildPresetMappings = (): Array<
  Omit<MusicImportMapping, "id" | "createdAt" | "lastUsedAt">
> => {
  return BUILTIN_PRESETS.map((p) => ({
    name: p.name,
    sourceSystem: p.sourceSystem,
    headerSignature: computeHeaderSignature(p.headers),
    columnMap: p.columnMap,
    isDefault: true,
  }));
};

/**
 * Heuristic: given an unknown header row, suggest a column → schema-field
 * mapping by name similarity. The user can then accept or override.
 *
 * WHY a small lookup table not fuzzy match: PRO column names are stable
 * jargon ("ISRC", "ISWC", "Composer"). A literal-or-substring match
 * catches the realistic variants ("Recording ISRC", "Track Title")
 * without the false-positive risk of edit-distance matching.
 */
export const suggestColumnMap = (
  headers: string[]
): Record<string, MusicLibrarySchemaField> => {
  const HINTS: Array<[RegExp, MusicLibrarySchemaField]> = [
    [/(^|\b)cart(\s*id)?(\b|$)|^id$|^cut\s*id$/i, "cartId"],
    [/^title$|^song(\s*title)?$|^track(\s*title)?$|^name$/i, "title"],
    [/^artist$|^performer$|^featured\s*artist$/i, "artist"],
    [/^composer$|^writer$|^songwriter$/i, "composer"],
    [/^publisher$|^pub$/i, "publisher"],
    [/^isrc$|recording.*isrc/i, "isrc"],
    [/^iswc$|work.*iswc/i, "iswc"],
    [/^album$|^lp$|album.*title/i, "album"],
    [/^label$|^marketing\s*label$|^record\s*label$/i, "label"],
    [/^length$|^duration$|^runtime$|seconds|^len$/i, "durationSeconds"],
    [/^license$|^pro$|^rights$|society/i, "licenseSource"],
  ];

  const out: Record<string, MusicLibrarySchemaField> = {};
  const taken = new Set<MusicLibrarySchemaField>();

  for (const h of headers) {
    for (const [rx, field] of HINTS) {
      if (taken.has(field)) continue;
      if (rx.test(h)) {
        out[h] = field;
        taken.add(field);
        break;
      }
    }
  }
  return out;
};
