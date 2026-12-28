/**
 * Pure composition function for todo:getTodayLineup.
 *
 * Extracted from the IPC handler so it can be unit-tested without booting
 * SQLite or the full Electron app. The handler only gathers inputs (active
 * profiles + today's queue rows) and delegates here.
 *
 * Design rationale: keeping all "business logic" here (state mapping, alert
 * counting, sorting) means the handler is a thin data-fetching shell with no
 * untestable branches.
 *
 * WHY this was rewritten (Nov 2026): the Today card disagreed with the week
 * strip and the day details window about the same day. It kept ONE row per
 * show regardless of whether that row was the program or its promo, listed
 * every show that has promos enabled under "Promos" only, picked the
 * most-progressed row instead of the latest, and did not recognise the
 * database's status for a held file ("pending"), so held files read
 * "Awaiting download". It now uses the shared day rule (dayStatusSummary) and
 * treats a show's program and its promo as two separate lines.
 */
import type {
  IShowProfile,
  TodayLineupEntry,
  TodayLineupResponse,
} from "../../shared/types";
import { dayProfileIds, pickLatestRow } from "../../shared/dayStatusSummary";

/** Shape of a release-queue row as handed over by the IPC handler. */
export interface QueueRowInput {
  id: number;
  profile_id: number;
  status: string;
  release_time: string | null;
  /**
   * The day this row counts for. The handler passes the calendar's day here,
   * which for a weekend show may be a day other than the one in the filename.
   */
  parsed_airdate: string | null;
  file_path: string;
  tagging_state: string | null;
  /** SQLite stores booleans as 0/1 integers — not a JS boolean. */
  is_promo: number;
  error_message: string | null;
  /** Lets a row be named even when its profile is not scheduled today. */
  profile_name?: string;
}

/** All inputs the composer needs — fully injectable for testing. */
export interface ComposeInput {
  /** YYYY-MM-DD for today; used to filter queue rows by parsed_airdate. */
  todayIso: string;
  /** "0"-"6" Sunday-first; matches profile.schedule.daySchedule keys. */
  dayOfWeek: string;
  activeProfiles: IShowProfile[];
  queueRows: QueueRowInput[];
}

/**
 * Map a release_queue status string to a TodayLineupEntry pipelineState.
 *
 * WHY these mappings:
 *   - "error"                → "error"   (row exists, processing failed)
 *   - "released"/"confirmed" → "released" (delivered to automation)
 *   - "pending"/"scheduled"  → "held"    (waiting for release_time)
 *   - "processed"            → "processed" (in holding, not yet released)
 *   - anything else          → "awaiting" (catch-all; shouldn't appear normally)
 *
 * WHY both "pending" and "scheduled": the database stores a held file as
 * "pending"; the calendar service renames it "scheduled" for display. This
 * function used to know only "scheduled", which the database never contains,
 * so every held file fell through to "awaiting". Accepting both means it is
 * right whichever source the rows came from.
 */
const pipelineStateFromQueueStatus = (
  status: string,
): TodayLineupEntry["pipelineState"] => {
  switch (status) {
    case "error":
      return "error";
    case "released":
    case "confirmed":
      return "released";
    case "pending":
    case "scheduled":
      return "held";
    case "processed":
      return "processed";
    default:
      return "awaiting";
  }
};

/**
 * Derive the human-readable release detail line for a queue row.
 *
 * For already-released rows we show "released N minutes ago" so the operator
 * can immediately tell it went out on time. For held/scheduled rows we show
 * the scheduled release clock time so the operator knows when to expect it.
 */
const formatReleaseDetail = (releaseTime: string | null, status: string): string => {
  if (!releaseTime) return status;
  const t = new Date(releaseTime);
  const now = Date.now();
  const ms = t.getTime();
  // A malformed timestamp must not print "releases at NaN:NaN".
  if (Number.isNaN(ms)) return status;

  if (status === "released" || status === "confirmed") {
    const minsAgo = Math.max(0, Math.round((now - ms) / 60000));
    if (minsAgo === 0) return "just released";
    // WHY switch units: "released 1700m ago" (a file released yesterday for
    // today's airing) is correct and unreadable.
    if (minsAgo < 90) return `released ${minsAgo}m ago`;
    const hoursAgo = Math.round(minsAgo / 60);
    if (hoursAgo < 36) return `released ${hoursAgo}h ago`;
    return `released ${Math.round(hoursAgo / 24)}d ago`;
  }

  // Held / scheduled — show the release clock time in 12-hour format
  const hh = t.getHours();
  const mm = String(t.getMinutes()).padStart(2, "0");
  const ampm = hh >= 12 ? "PM" : "AM";
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `releases at ${h12}:${mm} ${ampm}`;
};

/**
 * Map pipeline state + tagging state to the UI action button type.
 *
 * WHY: The renderer shows a single per-row action button. Tagging states
 * take priority over pipeline errors because they need explicit user choice
 * (approve/reject vs simply retry), and presenting two buttons would clutter
 * the compact lineup view.
 */
const needsAttentionFor = (
  pipelineState: TodayLineupEntry["pipelineState"],
  taggingState: string | null,
): TodayLineupEntry["needsAttention"] => {
  if (taggingState === "awaiting_verification") return "verify";
  if (taggingState === "manual_pending") return "tag";
  if (pipelineState === "error") return "retry";
  return null;
};

/**
 * Sort comparator: ascending airtime, nulls last.
 * WHY: The operator reads the lineup chronologically; unknown airtimes go
 * at the end so they don't push known schedule items down.
 */
const byAirtime = (a: TodayLineupEntry, b: TodayLineupEntry): number => {
  if (a.airtime === b.airtime) return 0;
  if (a.airtime == null) return 1;
  if (b.airtime == null) return -1;
  return a.airtime.localeCompare(b.airtime);
};

/**
 * Compose the today-lineup response from pre-fetched data.
 *
 * This function contains zero I/O — every input is passed in.
 * The handler is responsible only for fetching from SQLite and patching
 * alerts.missingFileCount after the fact (fs.existsSync can't be called here).
 *
 * Rules, all shared with the week strip and day details (dayStatusSummary):
 *   - A show's program and its promo are separate lines. A show with promos
 *     enabled appears in BOTH lists, each with its own file's state.
 *   - The latest row (highest id) for that show and kind represents it;
 *     cancelled rows are ignored.
 *   - A file that exists for today is listed even when its show is not
 *     scheduled today — a delivered file must never be invisible.
 *
 * @param input - Active profiles, today's queue rows, and date context.
 * @returns Fully-populated TodayLineupResponse (missingFileCount always 0 here).
 */
export const composeTodayLineup = (input: ComposeInput): TodayLineupResponse => {
  const { todayIso, dayOfWeek, activeProfiles, queueRows } = input;

  // Filter to profiles that are active AND scheduled on this day-of-week.
  // DayScheduleEntry uses `airtime` (HH:MM) — presence of the key IS the
  // "enabled" flag. An absent daySchedule[dow] means not airing today.
  const expectedToday = activeProfiles.filter(
    (p) =>
      p.active &&
      p.schedule?.enabled &&
      p.schedule.daySchedule?.[dayOfWeek],
  );
  const profileById = new Map(activeProfiles.map((p) => [p.id, p]));

  // Bucket today's rows by show, keeping program rows and promo rows apart.
  const programRows = new Map<number, QueueRowInput[]>();
  const promoRows = new Map<number, QueueRowInput[]>();
  for (const row of queueRows) {
    // Defensive: the handler already scopes rows to today, but a caller that
    // passes a wider set must not leak other days into today's card.
    if (row.parsed_airdate?.split("T")[0] !== todayIso) continue;
    const bucket = row.is_promo ? promoRows : programRows;
    const list = bucket.get(row.profile_id) ?? [];
    list.push(row);
    bucket.set(row.profile_id, list);
  }

  let errorCount = 0;
  let lateDeliveryCount = 0;
  // missingFileCount is 0 here — the handler patches it after checking the
  // filesystem with fs.existsSync, which cannot be injected purely.

  /** Builds one line of the card for a show's program or its promo. */
  const buildEntry = (
    profileId: number,
    isPromo: boolean,
    rows: QueueRowInput[],
  ): TodayLineupEntry => {
    const profile = profileById.get(profileId);
    const row = pickLatestRow(rows);
    const pipelineState = row ? pipelineStateFromQueueStatus(row.status) : "awaiting";

    // Read `airtime` — NOT `time`. Using the wrong key silently returns undefined
    // and all entries would show null airtimes. See src/shared/types.ts DayScheduleEntry.
    const airtime: string | null =
      profile?.schedule?.daySchedule?.[dayOfWeek]?.airtime ?? null;

    if (pipelineState === "error") errorCount++;

    // A late delivery: the scheduled release_time has passed but the file is
    // still held rather than released. This indicates the release scheduler
    // may have missed the window.
    if (
      row?.release_time &&
      pipelineState === "held" &&
      new Date(row.release_time).getTime() < Date.now()
    ) {
      lateDeliveryCount++;
    }

    return {
      profileId,
      // A row can outlive its profile being switched off; fall back to the
      // name stored with the row rather than dropping the line.
      profileName: profile?.name ?? rows[0]?.profile_name ?? `Profile ${profileId}`,
      airtime,
      isPromo,
      pipelineState,
      pipelineDetail: row
        ? formatReleaseDetail(row.release_time, row.status)
        : "awaiting download",
      releaseQueueId: row?.id ?? null,
      errorMessage: row?.error_message ?? null,
      needsAttention: needsAttentionFor(pipelineState, row?.tagging_state ?? null),
    };
  };

  // Scheduled shows ∪ shows that actually have a file today (same union the
  // week strip uses, so the card's count matches the strip's dots).
  const programs = dayProfileIds(
    expectedToday.map((p) => p.id),
    programRows,
  ).map((id) => buildEntry(id, false, programRows.get(id) ?? []));

  const promos = dayProfileIds(
    expectedToday.filter((p) => p.promo?.enabled).map((p) => p.id),
    promoRows,
  ).map((id) => buildEntry(id, true, promoRows.get(id) ?? []));

  // Sort both lists by airtime ascending, nulls last
  programs.sort(byAirtime);
  promos.sort(byAirtime);

  return {
    date: todayIso,
    programs,
    promos,
    alerts: {
      errorCount,
      lateDeliveryCount,
      missingFileCount: 0, // patched by IPC handler after filesystem check
    },
  };
};
