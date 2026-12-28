/**
 * Routes main-process `console.*` output into electron-log.
 *
 * WHY this exists: most of the main process logs with bare `console.log` —
 * ftp-poller (42 calls), watcher (47), profile-engine (54), ~275 in total.
 * electron-log only ever persisted what went through `logger`, so none of that
 * reached main.log. On an unattended machine that meant an ingest failure
 * ("the show never arrived") left no trace anywhere: the poller's own
 * "Found N matching files" / "Skipping X - already downloaded" messages, and
 * the secret-store's "credential must be re-entered" error, all evaporated.
 *
 * Patching console once here fixes every existing call site without touching
 * them, and keeps new `console.log` calls working the same way — nobody has to
 * remember to import the logger.
 *
 * SAFETY: electron-log's console transport snapshots the real console methods
 * at module-load time (node/transports/console.js builds its `consoleMethods`
 * map on require), so it still prints through the originals rather than
 * re-entering the patched functions. No recursion.
 */

/** The subset of electron-log's `functions` map this module consumes. */
export interface LogFunctions {
  log?: (...args: unknown[]) => void;
  error?: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
  info?: (...args: unknown[]) => void;
  debug?: (...args: unknown[]) => void;
}

/** Console-shaped target. Kept structural so tests need no global console. */
export type ConsoleLike = Record<string, unknown>;

/** Console methods worth redirecting; `verbose`/`silly` have no console analogue. */
const CAPTURED_LEVELS = ["log", "error", "warn", "info", "debug"] as const;

/**
 * Marker so a second call doesn't snapshot already-patched methods as the
 * "originals" — that would make restore() reinstate a patched function and
 * lose the real console for the rest of the process lifetime.
 */
const ORIGINALS = Symbol.for("airchain.captureConsole.originals");

/**
 * Redirects `target`'s logging methods to the matching electron-log functions.
 *
 * Levels missing from `functions` are left untouched, so a partially populated
 * logger degrades to "some levels captured" rather than replacing a console
 * method with undefined and crashing the first caller.
 *
 * @param target    - the console object to patch (the global console in production)
 * @param functions - electron-log's `log.functions` map
 * @returns a restore function that puts the original methods back
 */
export function captureConsole(target: ConsoleLike, functions: LogFunctions): () => void {
  const existing = target[ORIGINALS as unknown as string] as
    | Partial<Record<string, unknown>>
    | undefined;

  // Snapshot only on the first capture; later calls reuse the true originals.
  const originals: Partial<Record<string, unknown>> = existing ?? {};
  if (!existing) {
    for (const level of CAPTURED_LEVELS) {
      originals[level] = target[level];
    }
    target[ORIGINALS as unknown as string] = originals;
  }

  for (const level of CAPTURED_LEVELS) {
    const fn = functions[level];
    if (typeof fn === "function") {
      target[level] = fn;
    }
  }

  return () => {
    for (const level of CAPTURED_LEVELS) {
      if (level in originals) {
        target[level] = originals[level];
      }
    }
    delete target[ORIGINALS as unknown as string];
  };
}
