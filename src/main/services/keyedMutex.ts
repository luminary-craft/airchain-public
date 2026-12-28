/**
 * Serialises async work per key.
 *
 * WHY FtpService needs this: the pool holds ONE basic-ftp client per
 * host:port:user, and basic-ftp allows exactly one task per client. Handing the
 * same client to two callers does not queue them — it throws "User launched a
 * task while another one is still running" and closes the client, killing both
 * operations. A poll download and a UI folder-browse against the same server
 * did exactly that, losing a day's episode mid-transfer.
 *
 * The `busy` flag already on PooledConnection is not sufficient: it only stops
 * the idle reaper from closing a socket mid-transfer, and is never consulted
 * before issuing a command. This queues callers instead of rejecting them, so a
 * browse issued during a download simply waits its turn.
 *
 * Keys are pool keys, so several profiles pulling from the same host with the
 * same credentials share a queue (correct — they share the connection), while
 * different hosts stay fully concurrent.
 */
export class KeyedMutex {
  /**
   * Tail of the promise chain per key. Each new task is appended, so tasks run
   * in call order. The stored promise never rejects — see run() — so one
   * failure cannot wedge everything queued behind it.
   */
  private tails = new Map<string, Promise<unknown>>();

  /**
   * Run `fn` once every earlier task for `key` has settled.
   *
   * @param key - serialisation key (FtpService uses its pool key).
   * @param fn - the work; its resolved value or rejection is passed through.
   * @param onWait - called once, synchronously, if this task had to queue.
   * @returns whatever `fn` resolves to.
   */
  async run<T>(key: string, fn: () => Promise<T>, onWait?: () => void): Promise<T> {
    const previous = this.tails.get(key);

    // WHY the hook: Mission Control distinguishes "queued behind another
    // transfer on this connection" from "transferring but slow". Only a caller
    // that finds an existing tail is actually waiting; the first one through
    // must not report a wait.
    if (previous && onWait) onWait();

    const head = previous ?? Promise.resolve();

    // WHY catch on the CHAINED promise rather than on `fn`: the queue must
    // continue after a failure, but the caller still needs the real rejection.
    // Chaining from a caught copy gives both.
    const result = head.then(() => fn());
    const settled = result.catch(() => undefined);
    this.tails.set(key, settled);

    try {
      return await result;
    } finally {
      // Drop the entry only if nothing queued behind us, so the map holds at
      // most one entry per active host rather than growing without bound.
      if (this.tails.get(key) === settled) this.tails.delete(key);
    }
  }

  /** Number of keys with work queued or in flight. Test/diagnostic use. */
  pendingKeys(): number {
    return this.tails.size;
  }
}
