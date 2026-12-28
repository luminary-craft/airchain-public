/**
 * Stand-in data for the UI preview.
 *
 * SYNTHETIC ONLY. This file is committed, so it must never contain real
 * credentials, hostnames or file paths. Show names are public programme
 * titles; everything else is made up. Dates are generated relative to "now"
 * so the preview always shows a current-looking week.
 */

const pad = (n: number): string => String(n).padStart(2, "0");

/** YYYY-MM-DD for today plus `offset` days, in local time (like the app). */
export const isoDay = (offset = 0): string => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** ISO timestamp for today plus `offset` days at a local clock time. */
const at = (offset: number, hh: number, mm = 0): string => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  d.setHours(hh, mm, 0, 0);
  return d.toISOString();
};

const WEEKDAYS = ["1", "2", "3", "4", "5"];
const EVERY_DAY = ["0", "1", "2", "3", "4", "5", "6"];

interface ShowSeed {
  id: number;
  name: string;
  airtime: string;
  days: string[];
  promo: boolean;
  source: "ftp" | "folder";
  active?: boolean;
}

// EVERY_DAY rather than weekdays for most shows so the preview has a full
// lineup whatever day of the week it is opened on.
const SEEDS: ShowSeed[] = [
  { id: 1, name: "Midday Point", airtime: "05:00", days: EVERY_DAY, promo: true, source: "folder" },
  { id: 2, name: "Music To You", airtime: "06:30", days: EVERY_DAY, promo: true, source: "ftp" },
  { id: 3, name: "Tunes for Life", airtime: "09:00", days: EVERY_DAY, promo: true, source: "folder" },
  { id: 4, name: "Adventures in Orbit", airtime: "12:30", days: EVERY_DAY, promo: false, source: "folder" },
  { id: 5, name: "The Talk Arena Redux", airtime: "15:00", days: EVERY_DAY, promo: false, source: "ftp" },
  { id: 6, name: "One Minute in History", airtime: "17:45", days: WEEKDAYS, promo: false, source: "ftp" },
  { id: 7, name: "Songs for Kids", airtime: "19:00", days: WEEKDAYS, promo: false, source: "ftp", active: false },
];

const profileFromSeed = (s: ShowSeed) => ({
  id: s.id,
  name: s.name,
  active: s.active !== false,
  showName: s.name,
  showPrefix: s.name.split(" ").map((w) => w[0]).join("").toUpperCase(),
  source: {
    type: s.source,
    path: s.source === "ftp" ? "ftp://example.invalid/shows" : "C:/preview/incoming",
    credentials: { user: "", pass: "" },
    filePattern: "^SHOW_(?<year>\\d{4})(?<month>\\d{2})(?<day>\\d{2})\\.wav$",
    pollSchedule: "20 8 * * *",
    release: { enabled: true, strategy: "before", hoursBefore: 12 },
  },
  audio: {
    trim: { enabled: false, start: 0, end: 0 },
    normalization: { enabled: true, type: "ebu", targetLufs: -16, truePeak: -1.5, lra: 11 },
    compressor: { enabled: false },
    eq: { enabled: false, settings: { frequency: 80, q: 0.7, gain: 0 } },
    chain: [],
  },
  metadata: { enabled: false, bwf: {}, cart: {}, additional: {} },
  export: { path: "C:/preview/export", format: "wav" },
  schedule: {
    enabled: true,
    frequency: "daily",
    daySchedule: Object.fromEntries(s.days.map((d) => [d, { airtime: s.airtime }])),
  },
  promo: {
    enabled: s.promo,
    suffix: "_promo",
    // A complete tag-mix block so the editor's Promo tab can be opened.
    tagMix: {
      enabled: s.promo,
      tagFile: s.promo ? "C:/preview/tags/station-tag.wav" : "",
      autoApprove: false,
      detection: {
        method: "auto",
        engine: "whisper",
        silenceThresholdDb: -35,
        silenceMinDurationSec: 0.5,
        insertionDelaySec: s.id === 2 ? 1.0 : 0.3,
      },
      mixing: { duckLevelDb: -14, duckAttackMs: 600, duckReleaseMs: 1200, tagGainDb: 0 },
    },
  },
});

export const profiles = SEEDS.map(profileFromSeed);
export const activeProfiles = profiles.filter((p) => p.active);

/** One calendar row, in the shape calendarService returns. */
const program = (
  id: number,
  seed: ShowSeed,
  dayOffset: number,
  status: string,
  isPromo = false
) => ({
  id,
  profileId: seed.id,
  profileName: seed.name,
  filename: `${seed.name.replace(/\s+/g, "")}${isPromo ? "Promo" : ""}_${isoDay(dayOffset).replace(/-/g, "")}.wav`,
  airdate: isoDay(dayOffset),
  status,
  releaseTime: at(dayOffset, 0, 0),
  releasedAt: status === "released" ? at(dayOffset - 1, 12, 0) : undefined,
  isPromo: isPromo || undefined,
});

/**
 * A fortnight of days around today with a believable mix:
 * the past is released, today is mostly released with one held and one
 * missing, tomorrow is held, later days are empty (not in yet).
 */
export const calendarDays = (() => {
  const days: Array<{ date: string; programs: ReturnType<typeof program>[] }> = [];
  let id = 1000;
  for (let off = -7; off <= 7; off++) {
    const dow = String(new Date(new Date().setDate(new Date().getDate() + off)).getDay());
    const rows: ReturnType<typeof program>[] = [];
    for (const s of SEEDS) {
      if (s.active === false || !s.days.includes(dow)) continue;
      let status: string | null = "released";
      if (off === 0 && s.id === 4) status = "scheduled"; // held today
      if (off === 0 && s.id === 5) status = null; // nothing in yet today
      if (off === 1) status = s.id <= 4 ? "scheduled" : null;
      if (off === -2 && s.id === 6) status = "error";
      if (off > 1) status = null;
      if (status) rows.push(program(id++, s, off, status));
      // Tomorrow's Tunes for Life promo is approved but still held, so the day
      // view's Remove button can be tried.
      const promoStatus = off === 1 && s.id === 3 ? "scheduled" : off >= 0 && s.id === 2 ? "processed" : "released";
      if (s.promo && status) rows.push(program(id++, s, off, promoStatus, true));
    }
    if (rows.length) days.push({ date: isoDay(off), programs: rows });
  }
  return days;
})();

const seedById = (id: number): ShowSeed => SEEDS.find((s) => s.id === id)!;

const lineupEntry = (
  id: number,
  isPromo: boolean,
  pipelineState: string,
  pipelineDetail: string,
  needsAttention: string | null = null,
  releaseQueueId: number | null = 5000 + id
) => ({
  profileId: id,
  profileName: seedById(id).name,
  airtime: seedById(id).airtime,
  isPromo,
  pipelineState,
  pipelineDetail,
  releaseQueueId,
  errorMessage: null,
  needsAttention,
});

export const todayLineup = {
  date: isoDay(0),
  programs: [
    lineupEntry(1, false, "released", "released 13h ago"),
    lineupEntry(2, false, "released", "released 13h ago"),
    lineupEntry(3, false, "released", "released 10h ago"),
    lineupEntry(4, false, "held", "releases at 12:00 PM"),
    lineupEntry(5, false, "awaiting", "awaiting download", null, null),
  ],
  promos: [
    lineupEntry(1, true, "released", "released 2d ago"),
    lineupEntry(2, true, "processed", "releases at 12:00 AM", "verify", 6002),
    lineupEntry(3, true, "released", "released 3d ago"),
  ],
  alerts: { errorCount: 0, lateDeliveryCount: 0, missingFileCount: 0 },
};

export const promoWorkItems = [
  {
    releaseQueueId: 6002,
    profileId: 2,
    profileName: "Music To You",
    section: "verification",
    filename: `MusicToYouPromo_${isoDay(1).replace(/-/g, "")}.wav`,
    filePath: "C:/preview/holding/mty-promo.tagged.wav",
    taggedFilePath: "C:/preview/holding/mty-promo.tagged.wav",
    originalFilePath: "C:/preview/holding/mty-promo.original.wav",
    airdate: isoDay(1),
    releaseTime: at(1, 0, 0),
    taggingState: "awaiting_verification",
    verifiedStreak: 3,
    recommendAutoApprove: false,
    reviewFlags: [
      "Speech recognition hears the host until 21.3s, 2.8s after the tag starts. Last words: \u201c\u2026on the next Music to You.\u201d",
    ],
  },
  {
    releaseQueueId: 6003,
    profileId: 3,
    profileName: "Tunes for Life",
    section: "verification",
    filename: `TunesForLifePromo_${isoDay(1).replace(/-/g, "")}.wav`,
    filePath: "C:/preview/holding/tfl-promo.tagged.wav",
    taggedFilePath: "C:/preview/holding/tfl-promo.tagged.wav",
    originalFilePath: "C:/preview/holding/tfl-promo.original.wav",
    airdate: isoDay(1),
    releaseTime: at(1, 0, 0),
    taggingState: "awaiting_verification",
    verifiedStreak: 11,
    recommendAutoApprove: true,
    reviewFlags: [],
  },
];

export const engineStatus = {
  running: true,
  paused: false,
  activeWatchers: 3,
  activePollers: 3,
  pollingCount: 0,
  queueLength: 0,
  processingCount: 0,
};

const now = new Date().toISOString();
export const profileActivity = [
  { profileId: 1, profileName: "Midday Point", state: "watching", detail: "watching folder \u00b7 1 held, next release in 9h 4m", lastEventAt: now },
  { profileId: 2, profileName: "Music To You", state: "downloading", detail: "MTY_show.wav \u00b7 62% of 118 MB", progress: 0.62, lastEventAt: now },
  { profileId: 3, profileName: "Tunes for Life", state: "released", detail: "released 12m ago", lastEventAt: now },
  { profileId: 4, profileName: "Adventures in Orbit", state: "watching", detail: "watching folder", lastEventAt: now },
  { profileId: 5, profileName: "The Talk Arena Redux", state: "polling-idle", detail: "next check in 3h 10m", lastEventAt: now, nextPollAt: at(0, 23, 0) },
  { profileId: 6, profileName: "One Minute in History", state: "error", detail: "FTP login refused", lastEventAt: now },
];

export const recentActivity = [
  { at: at(0, 8, 21), level: "info", category: "download", profileId: 2, profileName: "Music To You", message: "Downloaded MTY promo (4.1 MB)" },
  { at: at(0, 8, 22), level: "info", category: "process", profileId: 2, profileName: "Music To You", message: "Tag review FLAGGED: host still speaking after tag starts" },
  { at: at(0, 8, 30), level: "info", category: "release", profileId: 3, profileName: "Tunes for Life", message: "Released to automation" },
  { at: at(0, 8, 41), level: "error", category: "error", profileId: 6, profileName: "One Minute in History", message: "FTP login refused" },
];

export const recentJobs = SEEDS.slice(0, 6).map((s, i) => ({
  id: 9000 + i,
  profileId: s.id,
  filename: `${s.name.replace(/\s+/g, "")}_${isoDay(0).replace(/-/g, "")}.wav`,
  status: i === 5 ? "failed" : "completed",
  timestamp: at(0, 3 + i, 15),
  errorMessage: i === 5 ? "FTP login refused" : undefined,
  inputPath: "C:/preview/incoming/in.wav",
  outputPath: "C:/preview/holding/out.wav",
  durationMs: 4200 + i * 300,
}));

export const updateStatus = {
  state: "idle",
  currentVersion: "0.2.12",
  availableVersion: null,
  lastCheckedAt: now,
  lastError: null,
  lastDecision: null,
  downloadPercent: null,
  downloadedMb: null,
  totalMb: null,
  settings: { enabled: true, quietStartHour: 3, quietEndHour: 4 },
};

export const startupSettings = { openAtLogin: true, preventSleep: true, openAtLoginActive: true };

export const emailConfig = {
  enabled: false,
  smtp: { host: "", port: 587, secure: false, user: "", password: "" },
  notifications: { recipients: [], missedDeadline: true, processingErrors: true },
};

export const holdingDirectory = { path: "C:/preview/holding", isOverride: false };

/** A month of jobs for the History page: a few per day, one failure. */
export const historyJobs = (() => {
  const out: Array<Record<string, unknown>> = [];
  let id = 20000;
  for (let off = 0; off >= -20; off--) {
    for (const s of SEEDS.slice(0, 6)) {
      if (s.active === false) continue;
      const failed = off === -2 && s.id === 6;
      out.push({
        id: id++,
        profileId: s.id,
        profileName: s.name,
        filename: `${s.name.replace(/\s+/g, "")}_${isoDay(off + 1).replace(/-/g, "")}.wav`,
        durationSeconds: 3.2 + s.id,
        status: failed ? "failed" : "completed",
        timestamp: at(off, 3 + s.id, 15),
        errorMessage: failed ? "FTP login refused" : undefined,
      });
    }
  }
  return out;
})();

const review = (
  id: number,
  seedId: number,
  dayOffset: number,
  verdict: string,
  outcome: string,
  flags: string[] = []
) => ({
  id,
  profileId: seedId,
  profileName: seedById(seedId).name,
  filename: `${seedById(seedId).name.replace(/\s+/g, "")}Promo_${isoDay(dayOffset).replace(/-/g, "")}.wav`,
  verdict,
  outcome,
  cueSource: "auto",
  createdAt: at(dayOffset, 8, 22),
  flags,
  insertionSec: 21.4,
  lastWords: "…on the next " + seedById(seedId).name + ".",
});

export const tagReviews = [
  review(60, 2, 0, "flag", "pending", ["Speech recognition hears the host until 21.3s, 2.8s after the tag starts."]),
  review(59, 3, 0, "pass", "approved"),
  review(58, 1, -1, "pass", "auto_approved"),
  review(57, 2, -1, "pass", "rejected"),
  review(56, 3, -2, "flag", "approved", ["The mix is 3.0s longer than this show's usual promo."]),
  review(55, 2, -3, "flag", "rejected", ["Speech recognition hears the host until 24.0s, 3.1s after the tag starts."]),
  review(54, 1, -3, "pass", "approved"),
];
