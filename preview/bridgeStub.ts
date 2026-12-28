/**
 * Stand-in for the Electron preload bridge, for the UI preview only.
 *
 * WHY this exists: the preview must not be able to touch the station. Running
 * a second copy of the real app is unsafe (dev and installed builds share one
 * data folder, and a second engine would download and deliver files). So the
 * preview runs the screens alone in a browser and answers every bridge call
 * from the fixtures in this folder. There is no engine, database or network
 * behind it.
 *
 * Any method without a fixture answers `{ success: false }` and logs once.
 * WHY not a fake success: a silent `{ success: true }` would let a screen look
 * fine in the preview while depending on data nobody supplied.
 */
import * as fx from "./fixtures";

type Bridge = Window["bridgeApi"];

const ok = <T,>(data: T) => Promise.resolve({ success: true as const, data });

/** Preview-session state: which shows were switched to auto-approve, and what is still waiting. */
const autoApproveShows = new Set<number>();
let waitingPromos = [...fx.promoWorkItems];

/** In-memory settings, so the theme switch works within a preview session. */
const settings = new Map<string, unknown>();

/**
 * Typed against the real bridge so a renamed or removed method shows up as a
 * type error here instead of silently drifting. Values are cast because the
 * fixtures are deliberately minimal versions of the real shapes.
 */
const answers: Partial<Record<keyof Bridge, (...args: any[]) => unknown>> = {
  getProfiles: () => ok(fx.profiles),
  getActiveProfiles: () => ok(fx.activeProfiles),
  // The profile editor loads one profile by id. An unknown id fails, as it
  // would in the app, rather than opening an editor on nothing.
  getProfileById: (id: number) => {
    const profile = fx.profiles.find((p) => p.id === Number(id));
    return profile ? ok(profile) : Promise.resolve({ success: false as const, error: "Profile not found" });
  },
  getCalendarData: (_profileId?: number, start?: string, end?: string) =>
    ok(fx.calendarDays.filter((d) => (!start || d.date >= start) && (!end || d.date <= end))),
  getTodayLineup: () => ok(fx.todayLineup),
  // The waiting-promo list reacts to the two calls below, so "Switch to
  // auto-approve" can be tried end to end in the preview.
  getPromoWorkItems: () =>
    ok(
      waitingPromos.map((item) => ({
        ...item,
        recommendAutoApprove: item.recommendAutoApprove && !autoApproveShows.has(item.profileId),
      }))
    ),
  saveProfile: (profile: { id: number; promo?: { tagMix?: { autoApprove?: boolean } } }) => {
    if (profile?.promo?.tagMix?.autoApprove) autoApproveShows.add(profile.id);
    return ok(profile.id);
  },
  approveWaitingPromos: (profileId: number) => {
    const mine = waitingPromos.filter((i) => i.profileId === profileId && i.section === "verification");
    const flagged = mine.filter((i) => (i.reviewFlags?.length ?? 0) > 0);
    waitingPromos = waitingPromos.filter((i) => !mine.includes(i) || flagged.includes(i));
    return ok({ approved: mine.length - flagged.length, leftFlagged: flagged.length });
  },
  removePromo: (id: number) => {
    const item = waitingPromos.find((i) => i.releaseQueueId === id);
    waitingPromos = waitingPromos.filter((i) => i !== item);
    return ok({ filename: item?.filename ?? "promo.wav", filesLeft: [] });
  },
  restartPromo: (id: number) =>
    ok({ from: "folder", filename: waitingPromos.find((i) => i.releaseQueueId === id)?.filename ?? "promo.wav" }),
  // One promo has lost its untagged copy, so "Remove instead?" can be seen.
  rejectPromo: (id: number) => {
    const item = waitingPromos.find((i) => i.releaseQueueId === id);
    if (item?.profileId === 3) {
      return Promise.resolve({
        success: false as const,
        error: "The untagged copy of this promo is missing, so it cannot go back for manual tagging.",
        data: { originalMissing: true },
      });
    }
    waitingPromos = waitingPromos.map((i) => (i === item ? { ...i, section: "manual", taggingState: "manual_pending" } : i));
    return ok(undefined);
  },
  getEngineStatus: () => ok(fx.engineStatus),
  getProfileActivityStatus: () => ok(fx.profileActivity),
  getRecentActivity: () => ok(fx.recentActivity),
  getRecentJobs: () => ok(fx.recentJobs),
  getHistoryJobs: () => ok(fx.historyJobs),
  getHistoryTagReviews: () => ok(fx.tagReviews),
  getJobTimeline: (jobId: number) => {
    const job = fx.historyJobs.find((j) => j.id === jobId);
    if (!job) return Promise.resolve({ success: false as const, error: "Job not found" });
    const at = String(job.timestamp);
    return ok({
      job,
      events: [
        { type: "queued", at, message: `Queued: ${job.filename}` },
        { type: String(job.status), at, message: job.status === "failed" ? "Processing failed" : "Processed" },
      ],
    });
  },
  getJobsByDateRange: (profileId: number) =>
    ok(fx.recentJobs.filter((j) => j.profileId === profileId)),
  getReportHistory: () => ok([]),
  getHoldingOrphans: () => ok([]),
  listHoldingFiles: () => ok([]),
  getHoldingDirectory: () => ok(fx.holdingDirectory),
  // null = "status unknown"; the To Do weather card degrades to a plain link.
  weatherGetStatus: () => Promise.resolve({ success: false as const }),
  getUpdateStatus: () => ok(fx.updateStatus),
  getStartupSettings: () => ok(fx.startupSettings),
  getEmailConfig: () => ok(fx.emailConfig),
  getSetting: (key: string) => ok(settings.get(key) ?? null),
  setSetting: (key: string, value: unknown) => {
    settings.set(key, value);
    return ok(undefined);
  },
  // Buttons that would change the station do nothing here, and say so.
  showMessage: () => ok({ response: 1 }),
  pauseEngine: () => ok(undefined),
  resumeEngine: () => ok(undefined),
};

const warned = new Set<string>();

/**
 * Installs the stub on `window.bridgeApi`.
 * Must run before the app's first render: App reads the bridge at that point.
 *
 * @param initialTheme - Optional saved theme to pretend the operator chose.
 */
export function installBridgeStub(initialTheme?: string | null): void {
  if (initialTheme) settings.set("themeName", initialTheme);

  const stub = new Proxy(answers as Record<string, unknown>, {
    get(target, prop) {
      if (typeof prop !== "string") return undefined;
      if (prop in target) return target[prop];
      return (..._args: unknown[]) => {
        if (!warned.has(prop)) {
          warned.add(prop);
          console.warn(`[preview] bridgeApi.${prop} is not stubbed`);
        }
        return Promise.resolve({ success: false, error: `preview: ${prop} is not stubbed` });
      };
    },
    // `"method" in bridgeApi` and optional calls (`bridgeApi.x?.()`) must see
    // every method as present, as they are in the real app.
    has: () => true,
  });

  (window as unknown as { bridgeApi: unknown }).bridgeApi = stub;
}
