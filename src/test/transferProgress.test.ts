/**
 * Tests for the transfer detail line shown in Mission Control.
 *
 * WHY: the activity row said "Downloading" and nothing else, so a 37 MB file
 * on a ~100 KB/s link looked identical to a wedged transfer for six minutes.
 * The operator needs to see movement, not just a label.
 */
import { describe, it, expect } from "vitest";
import { formatBytes, formatTransferDetail } from "../shared/transferProgress";

describe("formatBytes", () => {
  it("scales to a sensible unit", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(37441152)).toBe("35.7 MB");
    expect(formatBytes(2 * 1024 ** 3)).toBe("2.0 GB");
  });

  it("handles zero", () => {
    expect(formatBytes(0)).toBe("0 B");
  });
});

describe("formatTransferDetail", () => {
  it("shows percent, rate and ETA when the total is known", () => {
    // 10 MB of 20 MB in 10s => 50%, 1.0 MB/s, ~10s left.
    const d = formatTransferDetail(10 * 1024 ** 2, 20 * 1024 ** 2, 10_000);
    expect(d).toContain("50%");
    expect(d).toContain("1.0 MB/s");
    expect(d).toContain("10s left");
  });

  it("falls back to bytes and rate when the total is unknown", () => {
    // No total from the listing: still prove movement.
    const d = formatTransferDetail(5 * 1024 ** 2, undefined, 5_000);
    expect(d).toContain("5.0 MB");
    expect(d).toContain("1.0 MB/s");
    expect(d).not.toContain("%");
  });

  it("omits the rate before enough time has passed to measure one", () => {
    // Dividing by ~0ms elapsed would print an absurd rate.
    const d = formatTransferDetail(1024, 2048, 0);
    expect(d).not.toContain("/s");
  });

  it("omits the ETA when nothing has moved yet", () => {
    // 0 bytes in 3s: rate is 0, so an ETA would be Infinity.
    const d = formatTransferDetail(0, 20 * 1024 ** 2, 3_000);
    expect(d).not.toContain("left");
    expect(d).toContain("0%");
  });

  it("never exceeds 100% if the server over-reports", () => {
    const d = formatTransferDetail(30, 20, 1_000);
    expect(d).toContain("100%");
  });

  it("reads as a queue wait when flagged", () => {
    // The lock case: queued behind another transfer on the same connection.
    expect(formatTransferDetail(0, 100, 4_000, { queued: true })).toBe("waiting for connection…");
  });
});
