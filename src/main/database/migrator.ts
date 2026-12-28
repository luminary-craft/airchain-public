/**
 * Database Migrator
 * 
 * This module handles database schema migrations - like a "version control system" for your database.
 * 
 * How it works:
 * 1. Reads migration files from the migrations/ folder
 * 2. Checks which ones have already been applied
 * 3. Runs any new migrations in order
 * 4. Records which migrations have been run
 * 
 * This ensures:
 * - Everyone's database has the same structure
 * - Updates are applied automatically
 * - Changes are tracked and reversible
 */

import fs from "fs";
import path from "path";

interface MigrationFile {
    name: string; // e.g., "001_initial_schema"
    sql: string; // The SQL to run
}

/**
 * Gets all migration files from the migrations directory, sorted by name.
 * The naming format is: ###_description.sql (e.g., 001_initial_schema.sql)
 * 
 * NOTE: In development, migrations are in src/main/database/migrations/
 * In production, they're bundled and need to be extracted to userData
 */
const getMigrationFiles = (): MigrationFile[] => {
    // Try multiple possible locations for migrations
    const possibleDirs = [
        // WHY first: in a packaged app the .sql files are shipped via
        // electron-builder extraResources (see electron-builder.yml) because
        // they are not bundled into out/ and cannot be read from inside asar.
        ...(process.resourcesPath ? [path.join(process.resourcesPath, "migrations")] : []),
        path.join(__dirname, "migrations"), // Development/relative to compiled code
        path.join(__dirname, "..", "database", "migrations"), // Alternative dev path
        path.join(__dirname, "..", "..", "database", "migrations"), // Another alternative
        path.join(process.cwd(), "src", "main", "database", "migrations"), // Source directory
    ];

    let migrationsDir: string | null = null;

    // Find the first directory that exists and has .sql files
    for (const dir of possibleDirs) {
        if (fs.existsSync(dir)) {
            const files = fs.readdirSync(dir).filter(f => f.endsWith(".sql"));
            if (files.length > 0) {
                migrationsDir = dir;
                break;
            }
        }
    }

    if (!migrationsDir) {
        console.log("[Migrations] No migration files found in any expected location");
        console.log("[Migrations] Searched:", possibleDirs);
        return [];
    }

    console.log(`[Migrations] Found migrations in: ${migrationsDir}`);

    // Read all .sql files
    const files = fs
        .readdirSync(migrationsDir)
        .filter((file) => file.endsWith(".sql"))
        .sort(); // Sort to ensure they run in order (001, 002, 003, etc.)

    return files.map((file) => ({
        name: file.replace(".sql", ""), // Remove .sql extension
        sql: fs.readFileSync(path.join(migrationsDir!, file), "utf-8"),
    }));
};

/**
 * Checks if a migration has already been applied.
 */
const isMigrationApplied = (db: any, migrationName: string): boolean => {
    try {
        const result = db
            .prepare("SELECT COUNT(*) as count FROM migrations WHERE name = ?")
            .get(migrationName);
        return result.count > 0;
    } catch (err) {
        // If migrations table doesn't exist yet, no migrations have been applied
        return false;
    }
};

/**
 * Records that a migration has been successfully applied.
 */
const recordMigration = (db: any, migrationName: string): void => {
    db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(
        migrationName,
        new Date().toISOString()
    );
};

/**
 * Programmatic migrations for changes that require conditional logic in TypeScript
 * rather than plain SQL. These run after all SQL file migrations, ordered by key name.
 *
 * WHY: SQLite has no conditional DDL (no IF EXISTS on ALTER TABLE RENAME COLUMN),
 * so column-rename migrations must inspect schema at runtime and branch in code.
 * Each function is idempotent — it checks current state before acting.
 */
const PROGRAMMATIC_MIGRATIONS: Record<string, (db: any) => void> = {
    /**
     * 006 - Fix download_history column names.
     *
     * Migration 001 accidentally created the table with `remote_path` /
     * `modification_time`, but every query in historyRepo.ts uses
     * `remote_filename` / `remote_mtime`.  This migration detects the old
     * column names and renames them so the app no longer crashes on "Run Now".
     *
     * Safe to run on databases that already have the correct names — the
     * column-existence check prevents a double-rename.
     */
    "006_fix_download_history_columns": (db: any) => {
        // PRAGMA table_info returns one row per column with a `name` field.
        const cols = db
            .prepare("PRAGMA table_info(download_history)")
            .all() as Array<{ name: string }>;

        const hasRemotePath = cols.some((c) => c.name === "remote_path");
        const hasModTime = cols.some((c) => c.name === "modification_time");

        if (hasRemotePath) {
            console.log(
                "[Migrations] download_history: renaming remote_path → remote_filename"
            );
            db.exec(
                "ALTER TABLE download_history RENAME COLUMN remote_path TO remote_filename"
            );
        }

        if (hasModTime) {
            console.log(
                "[Migrations] download_history: renaming modification_time → remote_mtime"
            );
            db.exec(
                "ALTER TABLE download_history RENAME COLUMN modification_time TO remote_mtime"
            );
        }

        if (!hasRemotePath && !hasModTime) {
            console.log(
                "[Migrations] download_history: columns already correct, no rename needed"
            );
        }
    },

    /**
     * 007 - Convert ScheduleConfig to per-day daySchedule map.
     *
     * Replaces flat `daysOfWeek` + `airtime` fields with a `daySchedule` map
     * where each day has its own airtime and optional releaseTime.
     * Also moves `customTime` from ReleaseConfig into per-day entries.
     *
     * Idempotent: skips profiles that already have `daySchedule` in their config.
     */
    "007_per_day_schedule": (db: any) => {
        const rows = db
            .prepare("SELECT id, config_json FROM profiles")
            .all() as Array<{ id: number; config_json: string }>;

        let migratedCount = 0;

        for (const row of rows) {
            const config = JSON.parse(row.config_json);

            // Skip if already migrated (idempotent check)
            if (config.schedule?.daySchedule) {
                continue;
            }

            const schedule = config.schedule;
            if (!schedule) continue;

            const daysOfWeek: number[] = schedule.daysOfWeek || [];
            const airtime: string = schedule.airtime || "08:00";
            const releaseConfig = config.source?.release;
            const customTime: string | undefined = releaseConfig?.customTime;

            // Build daySchedule map with string keys
            const daySchedule: Record<string, { airtime: string; releaseTime?: string }> = {};
            for (const day of daysOfWeek) {
                const entry: { airtime: string; releaseTime?: string } = { airtime };
                if (releaseConfig?.strategy === "custom" && customTime) {
                    entry.releaseTime = customTime;
                }
                daySchedule[String(day)] = entry;
            }

            // Update schedule: replace daysOfWeek+airtime with daySchedule
            config.schedule = {
                enabled: schedule.enabled ?? false,
                frequency: schedule.frequency || "weekly",
                daySchedule,
            };

            // Remove customTime from release config (now per-day)
            if (releaseConfig?.customTime) {
                delete releaseConfig.customTime;
            }

            db.prepare("UPDATE profiles SET config_json = ? WHERE id = ?")
                .run(JSON.stringify(config), row.id);
            migratedCount++;
        }

        console.log(
            `[Migrations] 007_per_day_schedule: migrated ${migratedCount} profile(s)`
        );
    },
};

/**
 * Runs all pending migrations.
 *
 * This is called when the app starts, ensuring the database is always up to date.
 */
export const runMigrations = (db: any): void => {
    console.log("[Migrations] Checking for pending migrations...");

    const migrations = getMigrationFiles();

    if (migrations.length === 0) {
        console.log("[Migrations] No migration files found");
        return;
    }

    let appliedCount = 0;

    for (const migration of migrations) {
        try {
            // Skip if already applied
            if (isMigrationApplied(db, migration.name)) {
                console.log(`[Migrations] ✓ ${migration.name} (already applied)`);
                continue;
            }

            // Apply the migration
            console.log(`[Migrations] → Applying ${migration.name}...`);
            db.exec(migration.sql);

            // Record it
            recordMigration(db, migration.name);

            console.log(`[Migrations] ✓ ${migration.name} applied successfully`);
            appliedCount++;
        } catch (error) {
            console.error(`[Migrations] ✗ Failed to apply ${migration.name}:`, error);
            throw new Error(`Migration ${migration.name} failed: ${error}`);
        }
    }

    // Run programmatic migrations after all SQL file migrations.
    // WHY: Sorted by key name so ordering is deterministic (e.g. 006 runs after 005).
    for (const [name, fn] of Object.entries(PROGRAMMATIC_MIGRATIONS).sort(([a], [b]) =>
        a.localeCompare(b)
    )) {
        try {
            if (isMigrationApplied(db, name)) {
                console.log(`[Migrations] ✓ ${name} (already applied)`);
                continue;
            }

            console.log(`[Migrations] → Applying programmatic migration ${name}...`);
            fn(db);
            recordMigration(db, name);
            console.log(`[Migrations] ✓ ${name} applied successfully`);
            appliedCount++;
        } catch (error) {
            console.error(`[Migrations] ✗ Failed to apply ${name}:`, error);
            throw new Error(`Migration ${name} failed: ${error}`);
        }
    }

    if (appliedCount > 0) {
        console.log(`[Migrations] Applied ${appliedCount} new migration(s)`);
    } else {
        console.log("[Migrations] Database is up to date");
    }
};

/**
 * Gets the list of applied migrations (for debugging/status).
 */
export const getAppliedMigrations = (db: any): string[] => {
    try {
        const rows = db.prepare("SELECT name FROM migrations ORDER BY id").all();
        return rows.map((row: any) => row.name);
    } catch (err) {
        return [];
    }
};
