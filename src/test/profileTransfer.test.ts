/**
 * Tests for profileTransferService — serialization/parsing of profile bundles
 * used by Settings → Backup & Migration to move profiles between machines.
 *
 * Pure functions only (no fs, no Electron), so these run everywhere.
 */
import { describe, it, expect } from "vitest";
import { createMockProfile } from "./helpers/testUtils";
import {
    serializeProfileBundle,
    parseProfileBundle,
    PROFILE_BUNDLE_FORMAT,
} from "../main/services/profileTransferService";

describe("profileTransferService", () => {
    describe("serializeProfileBundle", () => {
        it("produces a versioned bundle that omits database ids", () => {
            const profiles = [
                createMockProfile({ name: "Show A" }),
                createMockProfile({ name: "Show B", active: false }),
            ];

            const bundle = JSON.parse(serializeProfileBundle(profiles));

            expect(bundle.format).toBe(PROFILE_BUNDLE_FORMAT);
            expect(bundle.version).toBe(1);
            expect(typeof bundle.exportedAt).toBe("string");
            expect(bundle.profiles).toHaveLength(2);
            expect(bundle.profiles[0].name).toBe("Show A");
            // WHY: ids are per-database autoincrements; carrying them across
            // machines would collide with existing rows on import.
            expect(bundle.profiles[0].id).toBeUndefined();
            expect(bundle.profiles[1].active).toBe(false);
        });
    });

    describe("credential stripping", () => {
        const ftpProfile = () =>
            createMockProfile({
                name: "FTP Show",
                source: {
                    ...createMockProfile().source,
                    type: "ftp",
                    credentials: { user: "station", pass: "hunter2" },
                },
            });

        it("never includes passwords in the exported bundle", () => {
            const raw = serializeProfileBundle([ftpProfile()]);

            // WHY string-level check: the guarantee is about the file content
            // itself, not any particular object shape.
            expect(raw).not.toContain("hunter2");

            const bundle = JSON.parse(raw);
            // Username is kept to ease re-setup (not a secret on its own);
            // the password must be blanked.
            expect(bundle.profiles[0].source.credentials).toEqual({ user: "station", pass: "" });
        });

        it("does not mutate the caller's profile when stripping", () => {
            const profile = ftpProfile();
            serializeProfileBundle([profile]);
            expect(profile.source.credentials?.pass).toBe("hunter2");
        });

        it("leaves profiles without credentials untouched", () => {
            const profile = createMockProfile({ name: "Folder Show" });
            // The default mock is an FTP source with credentials; make this one
            // a plain folder source.
            delete profile.source.credentials;
            const bundle = JSON.parse(serializeProfileBundle([profile]));
            expect(bundle.profiles[0].source.credentials).toBeUndefined();
        });
    });

    describe("parseProfileBundle", () => {
        it("round-trips profiles serialized by serializeProfileBundle", () => {
            // WHY no credentials here: serialization deliberately blanks
            // passwords, so an exact source round-trip only holds without them
            // (credential stripping has its own describe block above).
            const base = createMockProfile({ name: "Round Trip" });
            delete base.source.credentials;
            const { profiles, errors } = parseProfileBundle(serializeProfileBundle([base]));

            expect(errors).toEqual([]);
            expect(profiles).toHaveLength(1);
            expect(profiles[0].name).toBe("Round Trip");
            expect(profiles[0].source).toEqual(base.source);
            expect(profiles[0].audio).toEqual(base.audio);
        });

        it("rejects malformed JSON", () => {
            const { profiles, errors } = parseProfileBundle("not json {{{");
            expect(profiles).toEqual([]);
            expect(errors.length).toBeGreaterThan(0);
        });

        it("rejects an unrecognized format marker", () => {
            const raw = JSON.stringify({ format: "something-else", version: 1, profiles: [] });
            const { profiles, errors } = parseProfileBundle(raw);
            expect(profiles).toEqual([]);
            expect(errors[0]).toMatch(/format/i);
        });

        it("rejects an unsupported version", () => {
            const raw = JSON.stringify({ format: PROFILE_BUNDLE_FORMAT, version: 99, profiles: [] });
            const { profiles, errors } = parseProfileBundle(raw);
            expect(profiles).toEqual([]);
            expect(errors[0]).toMatch(/version/i);
        });

        it("skips invalid profiles but keeps valid ones, reporting each error", () => {
            const good = createMockProfile({ name: "Valid Show" });
            const { id: _id, ...goodSansId } = good;
            const raw = JSON.stringify({
                format: PROFILE_BUNDLE_FORMAT,
                version: 1,
                exportedAt: new Date().toISOString(),
                profiles: [
                    goodSansId,
                    { name: "" }, // missing everything
                    { ...goodSansId, name: "No Source", source: undefined },
                ],
            });

            const { profiles, errors } = parseProfileBundle(raw);

            expect(profiles).toHaveLength(1);
            expect(profiles[0].name).toBe("Valid Show");
            expect(errors).toHaveLength(2);
        });

        it("tolerates unknown extra keys on the bundle and on profiles", () => {
            const good = createMockProfile({ name: "Future Proof" });
            const { id: _id, ...goodSansId } = good;
            const raw = JSON.stringify({
                format: PROFILE_BUNDLE_FORMAT,
                version: 1,
                someFutureField: true,
                profiles: [{ ...goodSansId, anotherFutureField: "x" }],
            });

            const { profiles, errors } = parseProfileBundle(raw);
            expect(errors).toEqual([]);
            expect(profiles).toHaveLength(1);
        });
    });
});
