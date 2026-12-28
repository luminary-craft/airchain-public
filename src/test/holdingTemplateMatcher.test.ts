/**
 * Tests for holdingTemplateMatcher — reverse-matching a holding-directory
 * filename against a profile's holdingTemplate to recover the airdate.
 *
 * WHY this exists: when a pending release_queue row is deleted (accidental
 * retry/cleanup click), its file strands in holding. To offer one-click
 * re-queue we must figure out which profile owns the file and what day it
 * was for — and the only record left is the templated filename itself.
 */
import { describe, it, expect } from "vitest";
import { matchHoldingFilename, attributeOrphan } from "../main/engine/holdingTemplateMatcher";

describe("matchHoldingFilename", () => {
    it("matches a template with an extension and 4-digit-year date block", () => {
        // Nightwatch: holdingTemplate "{showPrefix}_{year}{month}{day}.wav"
        const m = matchHoldingFilename("NWCH_20260705.wav", "{showPrefix}_{year}{month}{day}.wav");
        expect(m).not.toBeNull();
        expect(m!.airdate).toBe("2026-07-05");
    });

    it("matches a template without an extension (real file has one)", () => {
        // One Minute in History: holdingTemplate "OMA-{year}-{month}-{day}"
        const m = matchHoldingFilename("OMA-2026-07-08.wav", "OMA-{year}-{month}-{day}");
        expect(m).not.toBeNull();
        expect(m!.airdate).toBe("2026-07-08");
    });

    it("expands 2-digit years", () => {
        const m = matchHoldingFilename("SHOW_260705.wav", "SHOW_{year}{month}{day}.wav");
        expect(m).not.toBeNull();
        expect(m!.airdate).toBe("2026-07-05");
    });

    it("returns null when the filename does not fit the template", () => {
        expect(
            matchHoldingFilename("SomethingElse.wav", "{showPrefix}_{year}{month}{day}.wav")
        ).toBeNull();
    });

    it("returns null rather than throwing on a template with regex specials", () => {
        const m = matchHoldingFilename(
            "SHOW (final)_20260705.wav",
            "SHOW (final)_{year}{month}{day}.wav"
        );
        expect(m).not.toBeNull();
        expect(m!.airdate).toBe("2026-07-05");
    });

    it("matches when the template has no date tokens, yielding a null airdate", () => {
        const m = matchHoldingFilename("StaticName.wav", "StaticName.wav");
        expect(m).not.toBeNull();
        expect(m!.airdate).toBeNull();
    });

    it("tolerates unknown tokens by matching them loosely", () => {
        const m = matchHoldingFilename(
            "MyShow_ep12_20260705.wav",
            "{showName}_{episode}_{year}{month}{day}.wav"
        );
        expect(m).not.toBeNull();
        expect(m!.airdate).toBe("2026-07-05");
    });

    it("handles empty/undefined templates gracefully", () => {
        expect(matchHoldingFilename("file.wav", "")).toBeNull();
    });

    it("uses known token values to disambiguate profiles sharing a template shape", () => {
        // WHY: many profiles use "{showPrefix}_{year}{month}{day}.wav". With a
        // loose wildcard for {showPrefix}, NWCH_20260705.wav would match the
        // FIRST profile checked (e.g. MTY) and re-queue under the wrong show.
        const template = "{showPrefix}_{year}{month}{day}.wav";

        const wrong = matchHoldingFilename("NWCH_20260705.wav", template, { showPrefix: "MTY" });
        expect(wrong).toBeNull();

        const right = matchHoldingFilename("NWCH_20260705.wav", template, { showPrefix: "NWCH" });
        expect(right).not.toBeNull();
        expect(right!.airdate).toBe("2026-07-05");
    });

    it("falls back to loose matching when a token value is unknown or empty", () => {
        const m = matchHoldingFilename("NWCH_20260705.wav", "{showPrefix}_{year}{month}{day}.wav", {
            showPrefix: "",
        });
        expect(m).not.toBeNull();
    });

    it("NEVER matches an anchor-less template like {filename}", () => {
        // REGRESSION: In Tune Radio's holdingTemplate is "{filename}" — an
        // unknown token that became ^.+?$ and swallowed every orphan, causing
        // a Music To You episode to release under In Tune Radio's name.
        expect(matchHoldingFilename("MTY_20260710.wav", "{filename}")).toBeNull();
        expect(matchHoldingFilename("anything-at-all.mp3", "{custom}")).toBeNull();
    });

    it("an extension alone is NOT an anchor: {filename}.wav matches nothing", () => {
        // REGRESSION #2: NET News uses "{filename}.wav". The literal ".wav"
        // satisfied the first anchor rule, so ^.+?\.wav$ strictly matched
        // every WAV orphan and released a Music To You episode as NNN news.
        expect(matchHoldingFilename("MTY_20260710.wav", "{filename}.wav")).toBeNull();
        expect(matchHoldingFilename("whatever.wav", "{x}.wav")).toBeNull();
    });

    it("a real literal before the extension still anchors", () => {
        expect(matchHoldingFilename("NNN-NON-COMM.wav", "NNN-NON-COMM.wav")).not.toBeNull();
        expect(matchHoldingFilename("OMA-2026-07-08.wav", "OMA-{year}-{month}-{day}")).not.toBeNull();
    });
});

describe("attributeOrphan", () => {
    // The real-world lineup that caused the mis-release.
    const mty = {
        profileId: 8,
        template: "{showPrefix}_{year}{month}{day}.wav",
        // Profile field says MTYD but holding files were rendered from the
        // CAPTURED prefix "MTY" — strict literal match fails for its own file.
        tokenValues: { showPrefix: "MTYD", showName: "Music To You - Daily" },
        rowBasenames: ["MTY_20260715.wav", "MTY_20260716.wav"],
    };
    const mtyWeekend = {
        profileId: 11,
        template: "{showPrefix}_{year}{month}{day}.wav",
        tokenValues: { showPrefix: "MTYW", showName: "Music to You Weekend" },
        rowBasenames: ["MTYW_20260704.wav"],
    };
    const itr = {
        profileId: 2,
        template: "{filename}",
        tokenValues: { showPrefix: "ITR", showName: "In Tune Radio" },
        rowBasenames: ["ITR20260713.wav"],
    };
    const netNews = {
        profileId: 1,
        template: "{filename}.wav",
        tokenValues: { showPrefix: "NNN", showName: "NET News" },
        rowBasenames: ["NNN-NON-COMM.wav"],
    };

    it("attributes via loose match + filename-shape tie-break (the MTY incident)", () => {
        // Full real-world lineup including BOTH wildcard-template profiles
        // that stole this exact file in production (ITR, then NET News).
        const result = attributeOrphan("MTY_20260710.wav", [netNews, itr, mty, mtyWeekend]);
        expect(result).not.toBeNull();
        expect(result!.profileId).toBe(8);
        expect(result!.airdate).toBe("2026-07-10");
    });

    it("prefers a unique strict match over loose candidates", () => {
        const nwch = {
            profileId: 14,
            template: "{showPrefix}_{year}{month}{day}.wav",
            tokenValues: { showPrefix: "NWCH", showName: "Nightwatch" },
            rowBasenames: [],
        };
        const result = attributeOrphan("NWCH_20260705.wav", [itr, mty, nwch]);
        expect(result?.profileId).toBe(14);
        expect(result?.airdate).toBe("2026-07-05");
    });

    it("returns null when candidates remain ambiguous after the tie-break", () => {
        // Two profiles, same template shape, and the orphan's shape matches
        // BOTH profiles' history — no safe attribution exists.
        const a = { ...mty, profileId: 1, rowBasenames: ["MTY_20260101.wav"] };
        const b = { ...mtyWeekend, profileId: 2, rowBasenames: ["MTY_20260202.wav"] };
        expect(attributeOrphan("MTY_20260710.wav", [a, b])).toBeNull();
    });

    it("never attributes to an anchor-less template even when nothing else matches", () => {
        expect(attributeOrphan("Mystery.mp3", [itr])).toBeNull();
    });
});
