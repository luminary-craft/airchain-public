/**
 * Tests that profileRepo encrypts FTP/SFTP passwords at rest.
 *
 * The database row (config_json) must never contain the plaintext password;
 * profiles read back through the repo must have it decrypted; and legacy rows
 * with plaintext passwords must keep working (encrypted on next save).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { setupTestDb, teardownTestDb, canUseBetterSqlite3 } from "./helpers/dbSetup";
import { createMockProfile } from "./helpers/testUtils";

let testDb: any;

vi.mock("../main/database/connection", () => ({
    getConnection: () => testDb,
    closeConnection: vi.fn(),
    isStubDatabase: () => false,
    getDatabaseLoadError: () => null,
}));

// Reversible fake safeStorage (same scheme as secretStore.test.ts).
vi.mock("electron", () => ({
    safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (plain: string) => Buffer.from([...plain].reverse().join(""), "utf8"),
        decryptString: (buf: Buffer) => [...buf.toString("utf8")].reverse().join(""),
    },
}));

import {
    createProfile,
    getProfileById,
    getAllProfiles,
    updateProfile,
    encryptLegacyPlaintextPasswords,
} from "../main/database/repositories/profileRepo";

const describeDb = canUseBetterSqlite3 ? describe : describe.skip;

const ftpProfile = () => {
    const profile = createMockProfile({ name: "Secret FTP Show" });
    profile.source = {
        ...profile.source,
        type: "ftp",
        credentials: { user: "station", pass: "hunter2" },
    };
    const { id: _id, ...sansId } = profile;
    return sansId;
};

describeDb("profileRepo credential encryption", () => {
    beforeEach(async () => {
        testDb = await setupTestDb();
    });

    afterEach(async () => {
        await teardownTestDb(testDb);
        testDb = undefined;
    });

    it("stores no plaintext password in config_json", () => {
        const id = createProfile(ftpProfile());

        const row = testDb.prepare("SELECT config_json FROM profiles WHERE id = ?").get(id);
        expect(row.config_json).not.toContain("hunter2");
        expect(row.config_json).toContain("enc1:");
    });

    it("returns the decrypted password when reading profiles back", () => {
        const id = createProfile(ftpProfile());

        expect(getProfileById(id)?.source.credentials?.pass).toBe("hunter2");
        const fromAll = getAllProfiles().find((p) => p.id === id);
        expect(fromAll?.source.credentials?.pass).toBe("hunter2");
    });

    it("re-encrypts on update without corrupting the password", () => {
        const id = createProfile(ftpProfile());

        // Simulate an edit round-trip: load (decrypted), change something, save.
        const loaded = getProfileById(id)!;
        loaded.showName = "Renamed";
        expect(updateProfile(loaded)).toBe(true);

        const row = testDb.prepare("SELECT config_json FROM profiles WHERE id = ?").get(id);
        expect(row.config_json).not.toContain("hunter2");
        expect(getProfileById(id)?.source.credentials?.pass).toBe("hunter2");
    });

    it("still reads legacy rows whose password is plaintext", () => {
        // WHY: every profile created before this feature has a plaintext pass
        // in config_json; they must load as-is (and encrypt on next save).
        const legacy = ftpProfile();
        const configJson = JSON.stringify({
            source: legacy.source,
            audio: legacy.audio,
            metadata: legacy.metadata,
            export: legacy.export,
            promo: legacy.promo,
            schedule: legacy.schedule,
            showName: legacy.showName,
            showPrefix: legacy.showPrefix,
        });
        const result = testDb
            .prepare("INSERT INTO profiles (name, active, config_json) VALUES (?, 1, ?)")
            .run("Legacy Show", configJson);
        const id = Number(result.lastInsertRowid);

        expect(getProfileById(id)?.source.credentials?.pass).toBe("hunter2");
    });

    it("encryptLegacyPlaintextPasswords upgrades plaintext rows in place", () => {
        // One legacy plaintext row + one already-encrypted row.
        const legacy = ftpProfile();
        const configJson = JSON.stringify({ ...legacy, name: undefined });
        const inserted = testDb
            .prepare("INSERT INTO profiles (name, active, config_json) VALUES (?, 1, ?)")
            .run("Legacy Show", configJson);
        const legacyId = Number(inserted.lastInsertRowid);
        const modernId = createProfile({ ...ftpProfile(), name: "Modern Show" });

        const migrated = encryptLegacyPlaintextPasswords();

        expect(migrated).toBe(1); // only the legacy row needed rewriting
        for (const id of [legacyId, modernId]) {
            const row = testDb.prepare("SELECT config_json FROM profiles WHERE id = ?").get(id);
            expect(row.config_json).not.toContain("hunter2");
            expect(getProfileById(id)?.source.credentials?.pass).toBe("hunter2");
        }
    });

    it("leaves profiles without credentials untouched", () => {
        const profile = ftpProfile();
        delete (profile.source as any).credentials;
        const id = createProfile(profile);

        const loaded = getProfileById(id);
        expect(loaded?.source.credentials).toBeUndefined();
    });
});
