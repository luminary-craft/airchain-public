/**
 * Tests for ingest re-trigger dispatch.
 *
 * WHY this exists: "Retry stuck file" reported success and did nothing for
 * folder-source profiles. engine:retryDownload cleared the download-history
 * entry and then called triggerPoll() — but folder-watch profiles have no
 * poller, so triggerPoll silently no-ops and the file is never re-detected.
 *
 * engine:forceRedownload had already learned this and dispatched on
 * source.type; retryDownload never got the same treatment. Two copies of one
 * rule, one of them wrong. During the 2026-08-07 outage recovery that meant
 * every sftp/ftp show recovered on Retry while every folder show silently did
 * not — five weekend programs looked retried but had no queue row.
 *
 * The dispatch lives in one place now, and these tests pin it there.
 */
import { describe, it, expect, vi } from "vitest";
import { retriggerKindFor, retriggerIngest } from "../main/engine/retrigger";

describe("retriggerKindFor", () => {
  it("uses a folder scan for folder-watch profiles", () => {
    expect(retriggerKindFor("folder")).toBe("scan");
  });

  it("uses the poller for remote sources", () => {
    expect(retriggerKindFor("ftp")).toBe("poll");
    expect(retriggerKindFor("sftp")).toBe("poll");
  });

  it("defaults to the poller when the source type is unknown", () => {
    // Preserves the original behaviour for anything not explicitly folder.
    expect(retriggerKindFor(undefined)).toBe("poll");
    expect(retriggerKindFor("something-new")).toBe("poll");
  });
});

describe("retriggerIngest", () => {
  const fakeEngine = () => ({
    triggerScan: vi.fn().mockResolvedValue(1),
    triggerPoll: vi.fn().mockResolvedValue(undefined),
  });

  it("calls triggerScan — and NOT triggerPoll — for a folder profile", async () => {
    // The exact regression: this used to call triggerPoll and quietly do nothing.
    const engine = fakeEngine();
    const kind = await retriggerIngest(engine, 12, "folder");
    expect(engine.triggerScan).toHaveBeenCalledWith(12);
    expect(engine.triggerPoll).not.toHaveBeenCalled();
    expect(kind).toBe("scan");
  });

  it("calls triggerPoll — and NOT triggerScan — for an sftp profile", async () => {
    const engine = fakeEngine();
    const kind = await retriggerIngest(engine, 4, "sftp");
    expect(engine.triggerPoll).toHaveBeenCalledWith(4);
    expect(engine.triggerScan).not.toHaveBeenCalled();
    expect(kind).toBe("poll");
  });

  it("propagates failures rather than reporting a phantom success", async () => {
    // Retry claiming success while nothing happened is the whole bug; a thrown
    // scan must reach the caller so the handler can report it.
    const engine = fakeEngine();
    engine.triggerScan.mockRejectedValue(new Error("watch folder unreachable"));
    await expect(retriggerIngest(engine, 12, "folder")).rejects.toThrow("watch folder unreachable");
  });
});
