/**
 * Tests for the auto-update install gate.
 *
 * WHY this is the part worth testing hard: everything else in the update path
 * is electron-updater doing its job. This function decides whether to RESTART
 * THE APP, on a machine that is delivering audio to air. Getting it wrong drops
 * a release. The gate must refuse unless the clock is inside the quiet window
 * AND nothing is due to go out soon.
 */
import { describe, it, expect } from "vitest";
import {
  shouldInstallUpdate,
  resolveUpdateSettings,
  UPDATE_KEYS,
  UPDATE_DEFAULTS,
} from "../main/services/updateWindow";

/** 4 August 2026 at the given local time. */
const at = (h: number, m = 0) => new Date(2026, 7, 4, h, m, 0, 0);

const base = {
  quietStartHour: 3,
  quietEndHour: 4,
  updateReady: true,
  nextReleaseAt: null as Date | null,
  guardMinutes: 30,
};

describe("shouldInstallUpdate", () => {
  it("refuses when no update has been downloaded", () => {
    const d = shouldInstallUpdate({ ...base, updateReady: false, now: at(3, 15) });
    expect(d.install).toBe(false);
    expect(d.reason).toMatch(/no update/i);
  });

  it("installs inside the window with nothing queued", () => {
    expect(shouldInstallUpdate({ ...base, now: at(3, 15) }).install).toBe(true);
  });

  it("refuses outside the quiet window", () => {
    // Mid-morning: shows are being polled, processed and released.
    const d = shouldInstallUpdate({ ...base, now: at(10, 0) });
    expect(d.install).toBe(false);
    expect(d.reason).toMatch(/window/i);
  });

  it("treats the window as start-inclusive and end-exclusive", () => {
    expect(shouldInstallUpdate({ ...base, now: at(3, 0) }).install).toBe(true);
    expect(shouldInstallUpdate({ ...base, now: at(3, 59) }).install).toBe(true);
    expect(shouldInstallUpdate({ ...base, now: at(4, 0) }).install).toBe(false);
    expect(shouldInstallUpdate({ ...base, now: at(2, 59) }).install).toBe(false);
  });

  it("refuses when a release is due inside the guard interval", () => {
    // Restarting now could drop this delivery.
    const d = shouldInstallUpdate({
      ...base,
      now: at(3, 15),
      nextReleaseAt: at(3, 30),
    });
    expect(d.install).toBe(false);
    expect(d.reason).toMatch(/release/i);
  });

  it("allows a release that is comfortably beyond the guard", () => {
    expect(
      shouldInstallUpdate({ ...base, now: at(3, 0), nextReleaseAt: at(7, 0) }).install
    ).toBe(true);
  });

  it("refuses when a release is overdue", () => {
    // A pending row whose time has passed means the scheduler is about to fire
    // it — the worst possible moment to restart.
    const d = shouldInstallUpdate({
      ...base,
      now: at(3, 15),
      nextReleaseAt: at(3, 5),
    });
    expect(d.install).toBe(false);
    expect(d.reason).toMatch(/release/i);
  });

  it("treats the guard boundary as still too close", () => {
    const exactly = shouldInstallUpdate({
      ...base,
      now: at(3, 0),
      nextReleaseAt: at(3, 30), // exactly guardMinutes away
    });
    expect(exactly.install).toBe(false);

    const justOutside = shouldInstallUpdate({
      ...base,
      now: at(3, 0),
      nextReleaseAt: at(3, 31),
    });
    expect(justOutside.install).toBe(true);
  });

  it("supports a window that wraps past midnight", () => {
    const wrap = { ...base, quietStartHour: 23, quietEndHour: 2 };
    expect(shouldInstallUpdate({ ...wrap, now: at(23, 30) }).install).toBe(true);
    expect(shouldInstallUpdate({ ...wrap, now: at(1, 0) }).install).toBe(true);
    expect(shouldInstallUpdate({ ...wrap, now: at(2, 0) }).install).toBe(false);
    expect(shouldInstallUpdate({ ...wrap, now: at(12, 0) }).install).toBe(false);
  });

  it("never installs when the window is zero-length", () => {
    // Guards against a misconfiguration silently meaning "any time".
    const zero = { ...base, quietStartHour: 3, quietEndHour: 3 };
    expect(shouldInstallUpdate({ ...zero, now: at(3, 30) }).install).toBe(false);
    expect(shouldInstallUpdate({ ...zero, now: at(12, 0) }).install).toBe(false);
  });

  it("always explains itself", () => {
    // The reason is written to main.log; "it didn't update" must be answerable.
    for (const now of [at(3, 15), at(10, 0)]) {
      expect(shouldInstallUpdate({ ...base, now }).reason.length).toBeGreaterThan(0);
    }
  });
});

describe("resolveUpdateSettings", () => {
  it("defaults to enabled, 3am-4am", () => {
    expect(resolveUpdateSettings({})).toEqual(UPDATE_DEFAULTS);
  });

  it("honours explicit values", () => {
    expect(
      resolveUpdateSettings({
        [UPDATE_KEYS.enabled]: false,
        [UPDATE_KEYS.quietStartHour]: 23,
        [UPDATE_KEYS.quietEndHour]: 2,
      })
    ).toEqual({ enabled: false, quietStartHour: 23, quietEndHour: 2 });
  });

  it("falls back to the default hour for out-of-range or fractional values", () => {
    // A window that can never match would stop updates with no error anywhere.
    const r = resolveUpdateSettings({
      [UPDATE_KEYS.quietStartHour]: 25,
      [UPDATE_KEYS.quietEndHour]: 3.5,
    });
    expect(r.quietStartHour).toBe(UPDATE_DEFAULTS.quietStartHour);
    expect(r.quietEndHour).toBe(UPDATE_DEFAULTS.quietEndHour);
  });

  it("rejects junk hour values", () => {
    const r = resolveUpdateSettings({
      [UPDATE_KEYS.quietStartHour]: "not a number",
      [UPDATE_KEYS.quietEndHour]: null,
    });
    expect(r.quietStartHour).toBe(UPDATE_DEFAULTS.quietStartHour);
    expect(r.quietEndHour).toBe(UPDATE_DEFAULTS.quietEndHour);
  });

  it("accepts hour 0", () => {
    // Midnight is a legitimate boundary and must not be mistaken for missing.
    const r = resolveUpdateSettings({
      [UPDATE_KEYS.quietStartHour]: 0,
      [UPDATE_KEYS.quietEndHour]: 1,
    });
    expect(r.quietStartHour).toBe(0);
    expect(r.quietEndHour).toBe(1);
  });

  it("accepts numeric strings from a hand-edited settings file", () => {
    const r = resolveUpdateSettings({
      [UPDATE_KEYS.quietStartHour]: "2",
      [UPDATE_KEYS.quietEndHour]: "5",
    });
    expect(r).toMatchObject({ quietStartHour: 2, quietEndHour: 5 });
  });

  it("only disables on an explicit false", () => {
    // WHY: a missing or garbled value must not silently switch updates off —
    // that is the failure mode where the machine quietly stops being patched.
    expect(resolveUpdateSettings({ [UPDATE_KEYS.enabled]: "false" }).enabled).toBe(false);
    expect(resolveUpdateSettings({ [UPDATE_KEYS.enabled]: "yes" }).enabled).toBe(true);
    expect(resolveUpdateSettings({ [UPDATE_KEYS.enabled]: undefined }).enabled).toBe(true);
  });
});
