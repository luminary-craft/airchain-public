/**
 * Profile Repository - CRUD operations for the profiles table.
 *
 * Secrets: FTP/SFTP passwords are encrypted (safeStorage/DPAPI) inside
 * config_json at the write sites below and decrypted in rowToProfile, so
 * everything outside this module works with plaintext in memory while the
 * database only ever sees ciphertext. Legacy plaintext rows load unchanged
 * and get encrypted on their next save.
 */
import type { IShowProfile, SourceConfig } from "../../../shared/types";
import { getConnection } from "../connection";
import { encryptSecret, decryptSecret, isEncryptedSecret } from "../../utils/secretStore";

interface ProfileRow {
  id: number;
  name: string;
  active: number;
  config_json: string;
  created_at: string;
  updated_at: string;
}

/** Returns a copy of source with the password encrypted for storage. */
const sourceForStorage = (source: SourceConfig): SourceConfig => {
  if (!source?.credentials?.pass) return source;
  return {
    ...source,
    credentials: { ...source.credentials, pass: encryptSecret(source.credentials.pass) },
  };
};

/** Returns a copy of source with the stored password decrypted for use. */
const sourceFromStorage = (source: SourceConfig): SourceConfig => {
  if (!source?.credentials?.pass) return source;
  return {
    ...source,
    credentials: { ...source.credentials, pass: decryptSecret(source.credentials.pass) },
  };
};

/**
 * Converts a database row to an IShowProfile object.
 */
const rowToProfile = (row: ProfileRow): IShowProfile => {
  const config = JSON.parse(row.config_json) as Omit<IShowProfile, "id" | "name" | "active">;
  if (config.source) {
    config.source = sourceFromStorage(config.source);
  }
  return {
    id: row.id,
    name: row.name,
    active: Boolean(row.active),
    showName: (config as any).showName || "",
    showPrefix: (config as any).showPrefix || "",
    ...config,
  };
};

/**
 * Retrieves all profiles from the database.
 */
export const getAllProfiles = (): IShowProfile[] => {
  const db = getConnection();
  const rows = db
    .prepare(
      "SELECT id, name, active, config_json, created_at, updated_at FROM profiles ORDER BY name"
    )
    .all() as ProfileRow[];

  return rows.map(rowToProfile);
};

/**
 * Retrieves only active profiles from the database.
 */
export const getActiveProfiles = (): IShowProfile[] => {
  const db = getConnection();
  const rows = db
    .prepare(
      "SELECT id, name, active, config_json, created_at, updated_at FROM profiles WHERE active = 1 ORDER BY name"
    )
    .all() as ProfileRow[];

  return rows.map(rowToProfile);
};

/**
 * Retrieves a single profile by ID.
 */
export const getProfileById = (id: number): IShowProfile | null => {
  const db = getConnection();
  const row = db
    .prepare(
      "SELECT id, name, active, config_json, created_at, updated_at FROM profiles WHERE id = ?"
    )
    .get(id) as ProfileRow | undefined;

  return row ? rowToProfile(row) : null;
};

/**
 * Creates a new profile and returns its ID.
 */
export const createProfile = (profile: Omit<IShowProfile, "id">): number => {
  const db = getConnection();
  const configJson = JSON.stringify({
    source: sourceForStorage(profile.source),
    audio: profile.audio,
    metadata: profile.metadata,
    export: profile.export,
    promo: profile.promo,
    schedule: profile.schedule,
    showName: profile.showName,
    showPrefix: profile.showPrefix,
  });

  const stmt = db.prepare("INSERT INTO profiles (name, active, config_json) VALUES (?, ?, ?)");
  const result = stmt.run(profile.name, profile.active ? 1 : 0, configJson);
  return Number(result.lastInsertRowid);
};

/**
 * Updates an existing profile.
 */
export const updateProfile = (profile: IShowProfile): boolean => {
  const db = getConnection();
  const configJson = JSON.stringify({
    source: sourceForStorage(profile.source),
    audio: profile.audio,
    metadata: profile.metadata,
    export: profile.export,
    promo: profile.promo,
    schedule: profile.schedule,
    showName: profile.showName,
    showPrefix: profile.showPrefix,
  });

  const stmt = db.prepare(
    `UPDATE profiles 
     SET name = ?, active = ?, config_json = ?, updated_at = datetime('now')
     WHERE id = ?`
  );
  const result = stmt.run(profile.name, profile.active ? 1 : 0, configJson, profile.id);
  return result.changes > 0;
};

/**
 * Saves a profile (creates or updates based on ID).
 */
export const saveProfile = (profile: IShowProfile): number => {
  if (profile.id && profile.id > 0) {
    updateProfile(profile);
    return profile.id;
  }
  return createProfile(profile);
};

/**
 * One-time upgrade: rewrites any profile whose stored FTP/SFTP password is
 * still plaintext so it becomes encrypted at rest.
 *
 * WHY at startup (see main/index.ts): without this, pre-encryption profiles
 * would keep their plaintext password until the user happened to edit and
 * re-save each one. Idempotent — already-encrypted rows are not rewritten.
 *
 * @returns number of profiles rewritten
 */
export const encryptLegacyPlaintextPasswords = (): number => {
  try {
    const db = getConnection();
    const rows = db
      .prepare("SELECT id, name, active, config_json, created_at, updated_at FROM profiles")
      .all() as ProfileRow[];

    let migrated = 0;
    for (const row of rows) {
      try {
        const config = JSON.parse(row.config_json) as { source?: SourceConfig };
        const storedPass = config.source?.credentials?.pass;
        if (!storedPass || isEncryptedSecret(storedPass)) continue;

        // rowToProfile passes legacy plaintext through, updateProfile encrypts.
        if (updateProfile(rowToProfile(row))) migrated++;
      } catch (error) {
        // WHY per-row: one corrupt config_json must not block the others.
        console.warn(`[ProfileRepo] Skipped secret migration for profile ${row.id}:`, error);
      }
    }
    return migrated;
  } catch (error) {
    console.warn("[ProfileRepo] Secret migration failed:", error);
    return 0;
  }
};

/**
 * Deletes a profile by ID.
 */
export const deleteProfile = (id: number): boolean => {
  const db = getConnection();
  const stmt = db.prepare("DELETE FROM profiles WHERE id = ?");
  const result = stmt.run(id);
  return result.changes > 0;
};

/**
 * Toggles the active status of a profile.
 */
export const toggleProfileActive = (id: number): boolean => {
  const db = getConnection();
  const stmt = db.prepare(
    "UPDATE profiles SET active = NOT active, updated_at = datetime('now') WHERE id = ?"
  );
  const result = stmt.run(id);
  return result.changes > 0;
};
