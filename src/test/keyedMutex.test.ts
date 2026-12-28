/**
 * Tests for the per-connection serialisation used by FtpService.
 *
 * WHY this exists: FtpService pools one FTP client per host:port:user and
 * handed that same client to every caller. basic-ftp permits exactly one task
 * per client, so a poll download and a UI folder-browse hitting the same host
 * destroyed each other:
 *
 *   08:47:31  RETR EXSR_EXS5_08-21-26.mp2 (37 MB)   <- poll, in flight
 *   08:49:18  [FtpService] Listing directory: /     <- browser, same client
 *   08:49:18  [error] download failed: "User launched a task while another
 *             one is still running. Forgot to use 'await' or '.then()'?"
 *   08:49:18  [error] listDirectory failed: "Client is closed because ..."
 *
 * Both operations died and the day's episode was lost. This matters more now
 * that several shows are pulled from the same example host — they share a pool
 * key, so without serialisation they trample each other by design.
 */
import { describe, it, expect } from "vitest";
import { KeyedMutex } from "../main/services/keyedMutex";

const defer = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("KeyedMutex", () => {
  it("serialises operations sharing a key — never overlapping", async () => {
    const m = new KeyedMutex();
    let active = 0;
    let maxActive = 0;
    const task = async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await defer(5);
      active--;
    };

    await Promise.all([m.run("host", task), m.run("host", task), m.run("host", task)]);
    // The whole point: one at a time on a shared connection.
    expect(maxActive).toBe(1);
  });

  it("preserves call order on a key", async () => {
    const m = new KeyedMutex();
    const seen: number[] = [];
    await Promise.all(
      [1, 2, 3].map((n) =>
        m.run("host", async () => {
          await defer(n === 1 ? 8 : 1);
          seen.push(n);
        })
      )
    );
    expect(seen).toEqual([1, 2, 3]);
  });

  it("runs different keys concurrently", async () => {
    // Distinct hosts must not queue behind each other.
    const m = new KeyedMutex();
    let active = 0;
    let maxActive = 0;
    const task = async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await defer(5);
      active--;
    };
    await Promise.all([m.run("a", task), m.run("b", task)]);
    expect(maxActive).toBe(2);
  });

  it("a rejection does not poison the queue", async () => {
    // A failed download must not wedge every later poll on that host.
    const m = new KeyedMutex();
    const boom = m.run("host", async () => {
      throw new Error("transfer failed");
    });
    await expect(boom).rejects.toThrow("transfer failed");
    await expect(m.run("host", async () => "ok")).resolves.toBe("ok");
  });

  it("propagates the resolved value", async () => {
    const m = new KeyedMutex();
    await expect(m.run("host", async () => 42)).resolves.toBe(42);
  });

  it("does not leak a queue entry per key once drained", async () => {
    // Long-running app: one entry per host is fine, unbounded growth is not.
    const m = new KeyedMutex();
    await m.run("host", async () => undefined);
    await defer(1);
    expect(m.pendingKeys()).toBe(0);
  });
  it("signals onWait only when it actually has to queue", async () => {
    // Mission Control shows "waiting for connection" from this hook, so a
    // first-in-line caller must NOT report a wait.
    const m = new KeyedMutex();
    const waited: string[] = [];
    const first = m.run("host", async () => { await defer(10); }, () => waited.push("first"));
    const second = m.run("host", async () => undefined, () => waited.push("second"));
    await Promise.all([first, second]);
    expect(waited).toEqual(["second"]);
  });

  it("does not signal onWait across different keys", async () => {
    const m = new KeyedMutex();
    let waits = 0;
    await Promise.all([
      m.run("a", async () => { await defer(5); }, () => waits++),
      m.run("b", async () => { await defer(5); }, () => waits++),
    ]);
    expect(waits).toBe(0);
  });
});
