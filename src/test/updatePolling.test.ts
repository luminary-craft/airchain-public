/**
 * Tests for the Settings updater-status poll cadence.
 *
 * WHY this exists: the update card read its status once and never again. The
 * IPC call that starts a check resolves immediately, long before a ~180 MB
 * download finishes, so the card sat on "Checking…" until the page was
 * unmounted and remounted. The cadence has to be fast enough to track a live
 * download and slow enough not to hammer IPC while idle.
 */
import { describe, it, expect } from "vitest";
import { getStatusPollInterval, POLL_FAST_MS, POLL_SLOW_MS } from "../renderer/utils/updatePolling";

describe("getStatusPollInterval", () => {
  it("polls fast while a check or download is in flight", () => {
    // These are the two states that change on their own, without user action.
    expect(getStatusPollInterval("checking")).toBe(POLL_FAST_MS);
    expect(getStatusPollInterval("downloading")).toBe(POLL_FAST_MS);
  });

  it("polls slowly in settled states", () => {
    // A background check runs every 6h, so the card must still notice one
    // without the operator navigating away and back.
    expect(getStatusPollInterval("idle")).toBe(POLL_SLOW_MS);
    expect(getStatusPollInterval("ready")).toBe(POLL_SLOW_MS);
    expect(getStatusPollInterval("error")).toBe(POLL_SLOW_MS);
  });

  it("does not poll at all when the updater is disabled", () => {
    // Nothing can change it, so polling would be pure waste.
    expect(getStatusPollInterval("disabled")).toBeNull();
  });

  it("treats an unknown state as settled rather than not polling", () => {
    // A future state must degrade to "keep checking occasionally", never to
    // "stop updating the display".
    expect(getStatusPollInterval("something-new" as never)).toBe(POLL_SLOW_MS);
  });

  it("keeps the fast cadence meaningfully faster than the slow one", () => {
    expect(POLL_FAST_MS).toBeLessThan(POLL_SLOW_MS);
    // Fast enough that a progress bar looks live, not stepped.
    expect(POLL_FAST_MS).toBeLessThanOrEqual(2000);
  });
});
