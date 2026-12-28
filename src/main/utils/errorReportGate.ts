/**
 * ErrorReportGate - decides how an uncaught main-process error is surfaced.
 *
 * WHY this exists: the original handler popped a modal error box for every
 * uncaught exception/rejection. On an attended dev machine that's useful; on
 * an unattended production box nobody clicks OK and dialogs pile up while the
 * one channel someone actually watches (email) stays silent.
 *
 * Policy:
 *  - unpackaged (dev): show the dialog, never email (developer is watching).
 *  - packaged (production): never dialog; email each distinct error message
 *    at most once per cooldown window. Logging happens unconditionally in the
 *    caller and is not this class's concern.
 *
 * WHY pure/injectable: no Electron imports and an injectable clock so the
 * policy is fully unit-testable.
 */

export interface ErrorReportDecision {
  showDialog: boolean;
  sendEmail: boolean;
}

interface ErrorReportGateOptions {
  isPackaged: boolean;
  /** Injectable clock for tests; defaults to Date.now. */
  now?: () => number;
  /** Per-message email cooldown; defaults to 15 minutes. */
  emailCooldownMs?: number;
}

/** Cap on distinct messages remembered for rate limiting. */
const MAX_TRACKED_MESSAGES = 1000;

const DEFAULT_EMAIL_COOLDOWN_MS = 15 * 60 * 1000;

export class ErrorReportGate {
  private readonly isPackaged: boolean;
  private readonly now: () => number;
  private readonly emailCooldownMs: number;
  /** message -> last emailed timestamp. Map preserves insertion order for eviction. */
  private lastEmailed = new Map<string, number>();

  constructor(options: ErrorReportGateOptions) {
    this.isPackaged = options.isPackaged;
    this.now = options.now ?? Date.now;
    this.emailCooldownMs = options.emailCooldownMs ?? DEFAULT_EMAIL_COOLDOWN_MS;
  }

  decide(errorMessage: string): ErrorReportDecision {
    if (!this.isPackaged) {
      return { showDialog: true, sendEmail: false };
    }

    return { showDialog: false, sendEmail: this.shouldEmail(errorMessage) };
  }

  /** Number of distinct messages currently tracked (exposed for tests). */
  trackedMessageCount(): number {
    return this.lastEmailed.size;
  }

  private shouldEmail(errorMessage: string): boolean {
    const timestamp = this.now();
    const lastSent = this.lastEmailed.get(errorMessage);

    if (lastSent !== undefined && timestamp - lastSent < this.emailCooldownMs) {
      return false;
    }

    // Re-insert so recently-seen messages sit at the end of the Map's
    // insertion order and eviction below removes the oldest first.
    this.lastEmailed.delete(errorMessage);
    this.lastEmailed.set(errorMessage, timestamp);

    // WHY: crash loops can embed paths/timestamps in messages, producing
    // unbounded unique keys; evict oldest entries to cap memory.
    while (this.lastEmailed.size > MAX_TRACKED_MESSAGES) {
      const oldest = this.lastEmailed.keys().next().value;
      if (oldest === undefined) break;
      this.lastEmailed.delete(oldest);
    }

    return true;
  }
}
