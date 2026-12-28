/**
 * Tests for PromoStreakService — tracks, per profile, how many times in a row
 * the auto-tagger's output was approved without intervention, and decides when
 * to recommend switching the profile to auto-approve.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
    PromoStreakService,
    AUTO_APPROVE_RECOMMEND_THRESHOLD,
} from "../main/services/promoStreakService";

describe("PromoStreakService", () => {
    let dir: string;
    let svc: PromoStreakService;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "streak-test-"));
        svc = new PromoStreakService(dir);
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it("starts at zero and increments on each approval", () => {
        expect(svc.getStreak(14)).toBe(0);
        svc.recordApproval(14);
        svc.recordApproval(14);
        expect(svc.getStreak(14)).toBe(2);
    });

    it("resets to zero on rejection", () => {
        svc.recordApproval(14);
        svc.recordApproval(14);
        svc.recordRejection(14);
        expect(svc.getStreak(14)).toBe(0);
    });

    it("tracks profiles independently", () => {
        svc.recordApproval(14);
        svc.recordApproval(7);
        svc.recordRejection(7);
        expect(svc.getStreak(14)).toBe(1);
        expect(svc.getStreak(7)).toBe(0);
    });

    it("recommends auto-approve only at/after the threshold", () => {
        for (let i = 0; i < AUTO_APPROVE_RECOMMEND_THRESHOLD - 1; i++) {
            svc.recordApproval(14);
        }
        expect(svc.shouldRecommendAutoApprove(14)).toBe(false);
        svc.recordApproval(14);
        expect(svc.shouldRecommendAutoApprove(14)).toBe(true);
    });

    it("does not nag after a dismissal until the streak grows past it", () => {
        for (let i = 0; i < AUTO_APPROVE_RECOMMEND_THRESHOLD; i++) {
            svc.recordApproval(14);
        }
        svc.dismissRecommendation(14);
        expect(svc.shouldRecommendAutoApprove(14)).toBe(false);

        // WHY re-recommend on further growth: continued flawless streaks are
        // new evidence; a single "not now" shouldn't silence the hint forever.
        svc.recordApproval(14);
        expect(svc.shouldRecommendAutoApprove(14)).toBe(true);
    });

    it("rejection also clears the dismissal marker", () => {
        for (let i = 0; i < AUTO_APPROVE_RECOMMEND_THRESHOLD; i++) {
            svc.recordApproval(14);
        }
        svc.dismissRecommendation(14);
        svc.recordRejection(14);
        // Build back up to threshold — recommendation should fire again.
        for (let i = 0; i < AUTO_APPROVE_RECOMMEND_THRESHOLD; i++) {
            svc.recordApproval(14);
        }
        expect(svc.shouldRecommendAutoApprove(14)).toBe(true);
    });

    it("persists across instances (survives app restart)", () => {
        svc.recordApproval(14);
        svc.recordApproval(14);
        const second = new PromoStreakService(dir);
        expect(second.getStreak(14)).toBe(2);
    });

    it("survives a corrupt storage file by starting fresh", () => {
        fs.writeFileSync(path.join(dir, "promo-streaks.json"), "{{{not json");
        const fresh = new PromoStreakService(dir);
        expect(fresh.getStreak(14)).toBe(0);
        fresh.recordApproval(14);
        expect(fresh.getStreak(14)).toBe(1);
    });
});
