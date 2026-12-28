/**
 * PromoStreakService - tracks, per profile, how many consecutive auto-tagged
 * promos were approved on the To-Do page without intervention.
 *
 * WHY: Manual verification is training wheels. Once the auto-tagger has been
 * right many times in a row for a show, the To-Do page recommends switching
 * that profile to auto-approve. A rejection resets the streak (the tagger got
 * one wrong, so confidence starts over).
 *
 * Storage: userData/promo-streaks.json — deliberately outside the profile
 * config so streak bookkeeping never churns profile rows or reloads watchers.
 */
import fs from "node:fs";
import path from "node:path";

/** Consecutive clean approvals before recommending auto-approve. */
export const AUTO_APPROVE_RECOMMEND_THRESHOLD = 5;

interface StreakRecord {
  streak: number;
  /**
   * Streak value at the moment the user dismissed the recommendation.
   * The banner stays hidden until the streak grows past this again —
   * continued flawless performance is new evidence worth re-surfacing.
   */
  dismissedAtStreak?: number;
}

type StreakStore = Record<string, StreakRecord>;

const STORE_FILENAME = "promo-streaks.json";

export class PromoStreakService {
  private readonly storePath: string;
  private store: StreakStore;

  /**
   * @param dir - Directory holding the store file. Injected so tests can use
   *   a temp dir; production passes Electron's userData path.
   */
  constructor(dir: string) {
    this.storePath = path.join(dir, STORE_FILENAME);
    this.store = this.load();
  }

  private load(): StreakStore {
    try {
      if (!fs.existsSync(this.storePath)) return {};
      const parsed = JSON.parse(fs.readFileSync(this.storePath, "utf8"));
      if (!parsed || typeof parsed !== "object") return {};
      return parsed as StreakStore;
    } catch (error) {
      // WHY start fresh: streaks are a convenience metric, never worth a crash.
      console.warn("[PromoStreak] Failed to load streak store, starting fresh:", error);
      return {};
    }
  }

  private persist(): void {
    try {
      fs.writeFileSync(this.storePath, JSON.stringify(this.store, null, 2), "utf8");
    } catch (error) {
      console.warn("[PromoStreak] Failed to persist streak store:", error);
    }
  }

  getStreak(profileId: number): number {
    return this.store[String(profileId)]?.streak ?? 0;
  }

  /** Clean approval (no cue adjustment) — the auto-tagger was right again. */
  recordApproval(profileId: number): number {
    const key = String(profileId);
    const record = this.store[key] ?? { streak: 0 };
    record.streak += 1;
    this.store[key] = record;
    this.persist();
    return record.streak;
  }

  /** Rejection — the auto-tagger got one wrong; confidence starts over. */
  recordRejection(profileId: number): void {
    // WHY also drop the dismissal marker: after a reset, a future threshold
    // crossing is a brand-new event and should surface again.
    this.store[String(profileId)] = { streak: 0 };
    this.persist();
  }

  /** User clicked "not now" on the recommendation banner. */
  dismissRecommendation(profileId: number): void {
    const key = String(profileId);
    const record = this.store[key] ?? { streak: 0 };
    record.dismissedAtStreak = record.streak;
    this.store[key] = record;
    this.persist();
  }

  shouldRecommendAutoApprove(profileId: number): boolean {
    const record = this.store[String(profileId)];
    if (!record) return false;
    if (record.streak < AUTO_APPROVE_RECOMMEND_THRESHOLD) return false;
    if (record.dismissedAtStreak !== undefined && record.streak <= record.dismissedAtStreak) {
      return false;
    }
    return true;
  }
}

// ── Singleton for main-process use ─────────────────────────────────────────
let instance: PromoStreakService | null = null;

/**
 * Returns the shared instance backed by Electron's userData directory.
 * WHY lazy + require: `app` is unavailable when this module is imported by
 * Vitest; tests construct PromoStreakService directly with a temp dir.
 */
export const getPromoStreakService = (): PromoStreakService => {
  if (!instance) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy electron access keeps this module importable under plain Node
    const { app } = require("electron");
    instance = new PromoStreakService(app.getPath("userData"));
  }
  return instance;
};
