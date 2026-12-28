/**
 * Profile Repository - Test-friendly CRUD operations.
 * 
 * This module provides database operations that accept a Database instance,
 * making them testable with in-memory databases.
 */

import type Database from 'better-sqlite3';
import type { IShowProfile } from '../../shared/types';

interface ProfileRow {
    id: number;
    name: string;
    active: number;
    config_json: string;
    created_at: string;
    updated_at: string;
}

/**
 * Converts a database row to an IShowProfile object.
 */
const rowToProfile = (row: ProfileRow): IShowProfile => {
    const config = JSON.parse(row.config_json);
    return {
        id: String(row.id),
        name: row.name,
        active: Boolean(row.active),
        showName: config.showName || '',
        showPrefix: config.showPrefix || '',
        source: config.source,
        audio: config.audio,
        metadata: config.metadata,
        export: config.export,
        promo: config.promo,
    };
};

/**
 * Converts an IShowProfile to database storage format.
 */
const profileToConfigJson = (profile: Partial<IShowProfile>) => {
    return JSON.stringify({
        source: profile.source,
        audio: profile.audio,
        metadata: profile.metadata,
        export: profile.export,
        promo: profile.promo,
        showName: profile.showName,
        showPrefix: profile.showPrefix,
    });
};

/**
 * Creates a new profile and returns its ID as a string.
 * 
 * @throws {Error} If profile is missing required fields
 * @throws {Error} If profile ID already exists
 */
export const createProfile = (db: Database.Database, profile: IShowProfile): string => {
    // Validate required fields
    if (!profile.name || typeof profile.name !== 'string') {
        throw new Error('Profile name is required');
    }

    const configJson = profileToConfigJson(profile);

    try {
        // Check if profile already has a numeric ID (from a previous insert or explicit test ID)
        const numericId = profile.id ? Number(profile.id) : null;

        if (numericId && !isNaN(numericId)) {
            // Explicit ID provided (testing scenario) - check for duplicates first
            const existing = db.prepare('SELECT id FROM profiles WHERE id = ?').get(numericId);
            if (existing) {
                throw new Error(`Profile with ID ${numericId} already exists`);
            }

            // Insert with specific ID
            const stmt = db.prepare(
                'INSERT INTO profiles (id, name, active, config_json) VALUES (?, ?, ?, ?)'
            );
            stmt.run(numericId, profile.name, profile.active ? 1 : 0, configJson);
            return String(numericId);
        }

        // Auto-increment ID (normal case)
        const stmt = db.prepare(
            'INSERT INTO profiles (name, active, config_json) VALUES (?, ?, ?)');
        const result = stmt.run(profile.name, profile.active ? 1 : 0, configJson);
        return String(result.lastInsertRowid);
    } catch (error: any) {
        if (error.message?.includes('UNIQUE constraint failed') ||
            error.message?.includes('already exists')) {
            throw new Error(`Profile with ID ${profile.id} already exists`);
        }
        throw error;
    }
};

/**
 * Retrieves a single profile by ID.
 * 
 * @returns Profile object or null if not found
 */
export const getProfileById = (db: Database.Database, id: string): IShowProfile | null => {
    const row = db
        .prepare(
            'SELECT id, name, active, config_json, created_at, updated_at FROM profiles WHERE id = ?'
        )
        .get(Number(id)) as ProfileRow | undefined;

    return row ? rowToProfile(row) : null;
};

/**
 * Retrieves all profiles from the database.
 */
export const getAllProfiles = (db: Database.Database): IShowProfile[] => {
    const rows = db
        .prepare(
            'SELECT id, name, active, config_json, created_at, updated_at FROM profiles ORDER BY name'
        )
        .all() as ProfileRow[];

    return rows.map(rowToProfile);
};

/**
 * Updates an existing profile.
 * 
 * @returns true if profile was updated, false if not found
 */
export const updateProfile = (
    db: Database.Database,
    id: string,
    profile: IShowProfile
): boolean => {
    const configJson = profileToConfigJson(profile);

    const stmt = db.prepare(
        `UPDATE profiles 
         SET name = ?, active = ?, config_json = ?, updated_at = datetime('now')
         WHERE id = ?`
    );
    const result = stmt.run(profile.name, profile.active ? 1 : 0, configJson, Number(id));
    return result.changes > 0;
};

/**
 * Deletes a profile by ID.
 * 
 * @returns true if profile was deleted, false if not found
 */
export const deleteProfile = (db: Database.Database, id: string): boolean => {
    const stmt = db.prepare('DELETE FROM profiles WHERE id = ?');
    const result = stmt.run(Number(id));
    return result.changes > 0;
};

/**
 * Retrieves only active profiles from the database.
 */
export const getActiveProfiles = (db: Database.Database): IShowProfile[] => {
    const rows = db
        .prepare(
            'SELECT id, name, active, config_json, created_at, updated_at FROM profiles WHERE active = 1 ORDER BY name'
        )
        .all() as ProfileRow[];

    return rows.map(rowToProfile);
};
