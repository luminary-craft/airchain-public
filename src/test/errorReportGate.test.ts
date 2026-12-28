/**
 * Tests for ErrorReportGate — decides how uncaught main-process errors are
 * surfaced: modal dialog (attended dev runs) vs. log + rate-limited email
 * (unattended packaged/server runs).
 */
import { describe, it, expect } from "vitest";
import { ErrorReportGate } from "../main/utils/errorReportGate";

const MINUTE = 60_000;

describe("ErrorReportGate", () => {
    it("shows dialogs and skips email in dev (unpackaged)", () => {
        const gate = new ErrorReportGate({ isPackaged: false, now: () => 0 });
        const decision = gate.decide("boom");
        expect(decision.showDialog).toBe(true);
        expect(decision.sendEmail).toBe(false);
    });

    it("never shows dialogs when packaged (unattended server)", () => {
        const gate = new ErrorReportGate({ isPackaged: true, now: () => 0 });
        expect(gate.decide("boom").showDialog).toBe(false);
    });

    it("emails the first occurrence of an error when packaged", () => {
        const gate = new ErrorReportGate({ isPackaged: true, now: () => 0 });
        expect(gate.decide("boom").sendEmail).toBe(true);
    });

    it("rate-limits repeat emails for the same message within the cooldown", () => {
        let t = 0;
        const gate = new ErrorReportGate({ isPackaged: true, now: () => t });

        expect(gate.decide("boom").sendEmail).toBe(true);
        t = 5 * MINUTE;
        expect(gate.decide("boom").sendEmail).toBe(false);
        t = 14 * MINUTE;
        expect(gate.decide("boom").sendEmail).toBe(false);
    });

    it("emails the same message again after the cooldown expires", () => {
        let t = 0;
        const gate = new ErrorReportGate({ isPackaged: true, now: () => t });

        expect(gate.decide("boom").sendEmail).toBe(true);
        t = 16 * MINUTE;
        expect(gate.decide("boom").sendEmail).toBe(true);
    });

    it("tracks distinct error messages independently", () => {
        const gate = new ErrorReportGate({ isPackaged: true, now: () => 0 });

        expect(gate.decide("error A").sendEmail).toBe(true);
        expect(gate.decide("error B").sendEmail).toBe(true);
        expect(gate.decide("error A").sendEmail).toBe(false);
    });

    it("does not let the seen-message map grow without bound", () => {
        let t = 0;
        const gate = new ErrorReportGate({ isPackaged: true, now: () => t });

        // WHY: a crash-looping service could emit thousands of unique messages
        // (e.g. with timestamps or paths embedded); the gate must cap memory.
        for (let i = 0; i < 5000; i++) {
            t = i;
            gate.decide(`unique error ${i}`);
        }
        expect(gate.trackedMessageCount()).toBeLessThanOrEqual(1000);
    });
});
