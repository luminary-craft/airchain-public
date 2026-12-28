/**
 * Profile Transfer Service - serialize/parse profile bundles for
 * backup and machine-to-machine migration (Settings → Backup & Migration).
 *
 * WHY pure functions: no fs or Electron imports here so the logic is unit
 * testable everywhere; the IPC layer (profileHandlers) owns dialogs and disk I/O.
 */
import type { IShowProfile } from "../../shared/types";

/** Marker identifying a JSON file as a Bridge profile bundle. */
export const PROFILE_BUNDLE_FORMAT = "bridge-profile-bundle";

/** Bump when the bundle shape changes incompatibly. */
export const PROFILE_BUNDLE_VERSION = 1;

/** A profile as carried inside a bundle — no database id (per-machine autoincrement). */
export type TransferableProfile = Omit<IShowProfile, "id">;

export interface ProfileBundle {
  format: typeof PROFILE_BUNDLE_FORMAT;
  version: number;
  exportedAt: string;
  profiles: TransferableProfile[];
}

export interface ParseBundleResult {
  profiles: TransferableProfile[];
  /** Human-readable reasons for anything rejected (whole bundle or single profiles). */
  errors: string[];
}

/**
 * Structural validation shared with the profiles:save IPC handler.
 *
 * WHY structural (not exhaustive): profiles are stored as opaque config JSON;
 * the engine tolerates missing optional fields. We only insist on the
 * sub-objects every engine flow dereferences unconditionally.
 */
export const isValidProfileShape = (profile: unknown): profile is TransferableProfile => {
  if (!profile || typeof profile !== "object") return false;

  const p = profile as Record<string, unknown>;

  if (typeof p.name !== "string" || p.name.trim().length === 0) return false;
  if (!p.source || typeof p.source !== "object") return false;
  if (!p.audio || typeof p.audio !== "object") return false;
  if (!p.metadata || typeof p.metadata !== "object") return false;
  if (!p.export || typeof p.export !== "object") return false;
  if (!p.promo || typeof p.promo !== "object") return false;

  return true;
};

/**
 * Serializes profiles into a pretty-printed bundle JSON string.
 *
 * Database ids are stripped — they are meaningless on another machine and
 * would collide with existing autoincrement rows on import.
 *
 * FTP/SFTP passwords are stripped too: bundle files are meant to be copied
 * between machines (and might end up in email, USB sticks, cloud drives), so
 * they must never carry secrets. The username is kept — it is not a secret on
 * its own and saves re-typing during import setup. The caller's profile
 * objects are never mutated.
 */
export const serializeProfileBundle = (profiles: IShowProfile[]): string => {
  const bundle: ProfileBundle = {
    format: PROFILE_BUNDLE_FORMAT,
    version: PROFILE_BUNDLE_VERSION,
    exportedAt: new Date().toISOString(),
    profiles: profiles.map((profile) => {
      const { id: _id, ...rest } = profile;
      if (!rest.source?.credentials) return rest;

      return {
        ...rest,
        source: {
          ...rest.source,
          credentials: { user: rest.source.credentials.user, pass: "" },
        },
      };
    }),
  };

  return JSON.stringify(bundle, null, 2);
};

/**
 * Parses and validates a bundle JSON string.
 *
 * Fatal problems (bad JSON, wrong format/version) yield no profiles plus one
 * error. Per-profile problems skip just that profile and report why, so one
 * corrupted entry cannot block migrating the rest.
 */
export const parseProfileBundle = (raw: string): ParseBundleResult => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      profiles: [],
      errors: [`File is not valid JSON: ${error instanceof Error ? error.message : String(error)}`],
    };
  }

  if (!parsed || typeof parsed !== "object") {
    return { profiles: [], errors: ["File does not contain a profile bundle object."] };
  }

  const bundle = parsed as Record<string, unknown>;

  if (bundle.format !== PROFILE_BUNDLE_FORMAT) {
    return {
      profiles: [],
      errors: [`Unrecognized file format — expected a "${PROFILE_BUNDLE_FORMAT}" export.`],
    };
  }

  if (bundle.version !== PROFILE_BUNDLE_VERSION) {
    return {
      profiles: [],
      errors: [
        `Unsupported bundle version ${String(bundle.version)} — this app supports version ${PROFILE_BUNDLE_VERSION}.`,
      ],
    };
  }

  if (!Array.isArray(bundle.profiles)) {
    return { profiles: [], errors: ["Bundle has no profiles array."] };
  }

  const profiles: TransferableProfile[] = [];
  const errors: string[] = [];

  bundle.profiles.forEach((candidate, index) => {
    if (isValidProfileShape(candidate)) {
      profiles.push(candidate);
    } else {
      const name =
        candidate && typeof candidate === "object" && typeof (candidate as any).name === "string"
          ? `"${(candidate as any).name}"`
          : `at position ${index + 1}`;
      errors.push(`Skipped invalid profile ${name}: missing required configuration sections.`);
    }
  });

  return { profiles, errors };
};
