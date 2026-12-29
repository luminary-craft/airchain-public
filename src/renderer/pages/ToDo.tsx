/**
 * To-Do Page — action-oriented "what needs my attention" dashboard.
 *
 * Three sections:
 *   1. This Week — rolling 7 days starting today, with status counts per day.
 *   2. Promos Needing Tags — files awaiting manual cue placement (PromoTab).
 *   3. Reports — last-generated timestamp per active profile, flagged if stale.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Card, Button, Pill, useToast } from "../components";
import { useTheme } from "../theme";
// Imported from the module, not the theme index: every state on this page
// gets its colour and word from the one mapping.
import { lampForDelivery } from "../theme/statusColors";
import { StatusLamp } from "../components/ui/StatusLamp";
import { Header } from "../components/layout/Header";
import { DayDetailsModal } from "../components/calendar";
import { usePromoActions, type PromoRef } from "../hooks/usePromoActions";
import { MissionControl } from "../components/missionControl";
import { PromoWaveformVisualizer } from "../components/visualizer/PromoWaveformVisualizer";
import { summarizeDayStatuses, dayProfileIds } from "../../shared/dayStatusSummary";
import type { IShowProfile } from "../../shared/types";
import { findReleaseCollisions, type HistoryJob } from "../../shared/history";
import type { IReport } from "../../shared/reportTypes";
import type { CalendarDay } from "../../main/services/calendarService";
import type { WeatherDaypartStatus } from "../../shared/weatherTypes";

/**
 * Compact auto-playing inline audio button — renders a single button that
 * toggles play/pause for a given file, with a tiny progress scrubber.
 *
 * WHY this exists: the verification row previously used the full native
 * <audio controls> player, which is ~300px wide with its play button on
 * the far left. That left a large horizontal gap between the operator's
 * "Listen" click target (right side of the row) and the actual play
 * control, making verification feel like constant mouse-tennis. This
 * component collapses the essentials into the same flex cluster as the
 * Reject/Approve buttons.
 */
const CompactAudioButton: React.FC<{
  path: string;
  onFileMissing?: () => void;
}> = ({ path, onFileMissing }) => {
  const { colors } = useTheme();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const onFileMissingRef = useRef(onFileMissing);
  useEffect(() => { onFileMissingRef.current = onFileMissing; }, [onFileMissing]);
  const notifiedMissingFor = useRef<string | null>(null);

  // WHY adjust-during-render (was sync setState at the top of the load effect):
  // resetting player state belongs to "prop changed", not "effect ran" — this
  // is the documented React pattern and avoids committing a stale frame.
  // https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes
  const [prevPath, setPrevPath] = useState(path);
  if (path !== prevPath) {
    setPrevPath(path);
    setError(null);
    setBlobUrl(null);
    setPlaying(false);
    setProgress(0);
  }

  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;

    window.bridgeApi.readAudioFile(path).then((res) => {
      if (cancelled) return;
      if (!res.success || !res.data) {
        const msg = res.error ?? "Failed to read file";
        if (/file not found/i.test(msg)) {
          setError("Already released");
          if (notifiedMissingFor.current !== path) {
            notifiedMissingFor.current = path;
            onFileMissingRef.current?.();
          }
        } else {
          setError(msg);
        }
        return;
      }
      const bytes = atob(res.data.data);
      const arr = new Uint8Array(bytes.length);
      for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
      createdUrl = URL.createObjectURL(new Blob([arr], { type: res.data.mimeType }));
      setBlobUrl(createdUrl);
    });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [path]);

  const toggle = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) el.play().catch(() => {});
    else el.pause();
  };

  if (error) {
    return (
      <span style={{ fontSize: "12px", color: colors.semantic.error }}>{error}</span>
    );
  }
  if (!blobUrl) {
    return (
      <span style={{ fontSize: "12px", color: colors.ink.light }}>Loading…</span>
    );
  }
  // Seek on click/drag. WHY: operators frequently need to scrub to near the end
  // of a promo to check the tag placement — they should not have to listen to
  // the full promo from zero.
  const seekFromEvent = (clientX: number, rect: DOMRect) => {
    const el = audioRef.current;
    if (!el || !el.duration || !isFinite(el.duration)) return;
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    el.currentTime = pct * el.duration;
    setProgress(pct);
  };

  const handleScrubStart = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const bar = e.currentTarget;
    const rect = bar.getBoundingClientRect();
    seekFromEvent(e.clientX, rect);
    const onMove = (ev: MouseEvent) => seekFromEvent(ev.clientX, rect);
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
      <Button variant="secondary" size="sm" onClick={toggle}>
        {playing ? "Pause" : "▶ Play"}
      </Button>
      <div
        onMouseDown={handleScrubStart}
        style={{
          width: "140px",
          height: "14px",
          display: "flex",
          alignItems: "center",
          cursor: "pointer",
          padding: "0 4px",
        }}
        title="Click or drag to scrub"
      >
        <div
          style={{
            position: "relative",
            width: "100%",
            height: "4px",
            borderRadius: "2px",
            backgroundColor: colors.ink.faint,
          }}
        >
          <div
            style={{
              width: `${progress * 100}%`,
              height: "100%",
              backgroundColor: colors.accent.primary,
              borderRadius: "2px",
              transition: "none",
            }}
          />
          <div
            style={{
              position: "absolute",
              top: "50%",
              left: `${progress * 100}%`,
              transform: "translate(-50%, -50%)",
              width: "10px",
              height: "10px",
              borderRadius: "50%",
              backgroundColor: colors.accent.primary,
              boxShadow: `0 0 0 2px ${colors.background.secondary}`,
              pointerEvents: "none",
            }}
          />
        </div>
      </div>
      <audio
        ref={audioRef}
        src={blobUrl}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => {
          const a = e.currentTarget;
          if (a.duration > 0) setProgress(a.currentTime / a.duration);
        }}
        style={{ display: "none" }}
      />
    </div>
  );
};

interface ToDoProps {
  onNavigate: (path: string) => void;
}

interface PromoWorkItem {
  releaseQueueId: number;
  profileId: number;
  profileName: string;
  section: "manual" | "verification";
  filename: string;
  filePath: string;
  taggedFilePath: string | null;
  originalFilePath: string | null;
  airdate: string | null;
  releaseTime: string;
  taggingState: string;
  /** Consecutive clean approvals of this profile's auto-tagged promos. */
  verifiedStreak?: number;
  /** True when the streak justifies suggesting auto-approve for this profile. */
  recommendAutoApprove?: boolean;
  /** Reasons the automated tag review flagged this promo (empty = passed/none). */
  reviewFlags?: string[];
}

/** Stale threshold for reports — flag if no report generated in this many days. */
const REPORT_STALE_DAYS = 7;

const fmtIsoDate = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * Returns 7 consecutive local days starting at `from` (today → today+6).
 *
 * WHY rolling instead of Monday→Sunday: on a Sunday a calendar week shows only
 * the day that's already nearly over, so the operator can't see what's coming
 * on Monday–Saturday. A rolling window always looks a full week ahead.
 */
const rollingWeek = (from: Date): Date[] =>
  Array.from({ length: 7 }, (_, i) => {
    // new Y/M/D (not +24h of ms) so DST changes can't shift a day boundary.
    return new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
  });

const fmtDayLabel = (d: Date): string =>
  d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

const daysAgo = (iso: string): number => {
  const ms = Date.now() - new Date(iso).getTime();
  return Math.max(0, Math.floor(ms / (24 * 60 * 60 * 1000)));
};

/**
 * The confirmation shown after a show is switched to auto-approve.
 *
 * WHY it spells out the counts: the button used to give no sign it had done
 * anything. The operator needs to know the switch took, what happened to the
 * promos that were waiting, and why any are still in the list.
 *
 * Exported for tests.
 *
 * @param showName - The show that was switched.
 * @param result - Counts from approving its waiting promos; undefined if that
 *   step failed (the switch itself still succeeded).
 */
export const autoApproveSwitchedToast = (
  showName: string,
  result: { approved: number; leftFlagged: number } | undefined
): { type: "success" | "warning"; title: string; message: string; duration: number } => {
  const title = `${showName} now auto-approves`;
  if (!result) {
    return {
      type: "warning",
      title,
      message: "The promos already waiting could not be approved automatically. Approve them below.",
      duration: 10000,
    };
  }
  const plural = (n: number) => (n === 1 ? "promo" : "promos");
  const parts: string[] = [];
  if (result.approved > 0) parts.push(`${result.approved} waiting ${plural(result.approved)} approved.`);
  if (result.leftFlagged > 0) {
    parts.push(
      `${result.leftFlagged} ${plural(result.leftFlagged)} held by the automatic check still ` +
        `${result.leftFlagged === 1 ? "needs" : "need"} you.`
    );
  }
  if (parts.length === 0) parts.push("No promos were waiting.");
  parts.push("New promos release without verification unless the check flags them.");
  return { type: result.leftFlagged > 0 ? "warning" : "success", title, message: parts.join(" "), duration: 10000 };
};

export const ToDo: React.FC<ToDoProps> = ({ onNavigate }) => {
  const { colors, tokens } = useTheme();
  const { toast } = useToast();
  const { removePromo, restartPromo } = usePromoActions();
  const [profiles, setProfiles] = useState<IShowProfile[]>([]);
  const [calendarDays, setCalendarDays] = useState<CalendarDay[]>([]);
  const [promoItems, setPromoItems] = useState<PromoWorkItem[]>([]);
  const [actingOn, setActingOn] = useState<number | null>(null);
  // Profile currently being switched to auto-approve via the recommendation banner.
  const [switchingProfileId, setSwitchingProfileId] = useState<number | null>(null);
  // Stranded holding files (no active queue row) — see todo:getHoldingOrphans.
  const [holdingOrphans, setHoldingOrphans] = useState<
    Array<{
      filename: string;
      filePath: string;
      sizeBytes: number;
      mtimeMs: number;
      matchedProfileId: number | null;
      matchedProfileName: string | null;
      parsedAirdate: string | null;
      isPromoFile: boolean;
    }>
  >([]);
  const [requeueing, setRequeueing] = useState<string | null>(null);
  // Jobs from the last few days, only to spot release-name clashes (below).
  const [recentHistoryJobs, setRecentHistoryJobs] = useState<HistoryJob[]>([]);
  const [reports, setReports] = useState<IReport[]>([]);
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);
  // Current-daypart weather status. null = unknown (failed or still loading);
  // the card degrades to just an "Open Weather" link in that case — To-Do
  // must never break because of the weather module.
  const [weatherStatus, setWeatherStatus] = useState<WeatherDaypartStatus | null>(null);

  // Per-row expansion (single row open at a time, across both sections — keeps
  // the page from becoming a wall of waveforms when many items are queued).
  const [expandedRowId, setExpandedRowId] = useState<number | null>(null);
  // Per-row cue position picked by the user in the visualizer (seconds).
  // Keyed by releaseQueueId so reopening a row remembers what was placed.
  const [cueByRow, setCueByRow] = useState<Record<number, number>>({});

  // After a Reject, the row is moved from verification → manual_pending by the
  // backend. We can't directly expand it because its releaseQueueId doesn't
  // exist in `manualItems` until the next loadAll. pendingExpand survives the
  // round-trip; an effect below applies it once the row reappears.
  const [pendingExpand, setPendingExpand] = useState<number | null>(null);
  const manualRowRefs = useRef<Map<number, HTMLDivElement | null>>(new Map());

  // ISO date of "today" as of the last load. Held in state so the rolling week
  // advances if the page stays open past midnight (loadAll runs every 30s).
  const [anchorIso, setAnchorIso] = useState(() => fmtIsoDate(new Date()));

  const weekDays = useMemo(() => {
    const [y, m, d] = anchorIso.split("-").map(Number);
    return rollingWeek(new Date(y, m - 1, d));
  }, [anchorIso]);

  const weekStart = weekDays[0];
  const weekEnd = weekDays[6];

  const loadAll = async () => {
    // Recompute the window here rather than reading weekStart/weekEnd: the 30s
    // interval below captures the first render's loadAll, so those would go
    // stale after midnight.
    const days = rollingWeek(new Date());
    setAnchorIso(fmtIsoDate(days[0]));
    const [profRes, calRes, promoRes, repRes, orphanRes, histRes] = await Promise.all([
      window.bridgeApi.getActiveProfiles(),
      window.bridgeApi.getCalendarData?.(undefined, fmtIsoDate(days[0]), fmtIsoDate(days[6])) ??
        Promise.resolve({ success: false }),
      window.bridgeApi.getPromoWorkItems(),
      window.bridgeApi.getReportHistory(),
      window.bridgeApi.getHoldingOrphans?.() ?? Promise.resolve({ success: false }),
      // Optional-call like the line above: a stale preload must not take the
      // whole dashboard down over a warning.
      window.bridgeApi.getHistoryJobs?.(3) ?? Promise.resolve({ success: false }),
    ]);
    if (profRes.success && profRes.data) setProfiles(profRes.data);
    if (calRes.success && calRes.data) setCalendarDays(calRes.data);
    if (promoRes.success && promoRes.data) setPromoItems(promoRes.data);
    if (repRes.success && repRes.data) setReports(repRes.data);
    if (orphanRes.success && orphanRes.data) setHoldingOrphans(orphanRes.data);
    if (histRes.success && histRes.data) setRecentHistoryJobs(histRes.data);
  };

  useEffect(() => {
    loadAll();
    // WHY: same 30s rhythm as Calendar — keeps counts fresh without IPC pressure.
    const t = setInterval(loadAll, 30_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Weather status — deliberately OUTSIDE loadAll and using the fast
  // weatherGetStatus handler (NEVER weatherGetPage: that one may hit the NWS
  // network and must not slow the To-Do load). Failures are swallowed
  // silently per plan: the card then shows only the "Open Weather" link.
  // Optional-call + fallback mirrors loadAll's getHoldingOrphans idiom so a
  // stale preload (method missing) can't crash the whole dashboard either.
  useEffect(() => {
    let cancelled = false;
    (window.bridgeApi.weatherGetStatus?.() ?? Promise.resolve({ success: false as const }))
      .then((res) => {
        if (!cancelled && res.success && res.data) setWeatherStatus(res.data);
      })
      .catch(() => {
        /* silent — see comment above */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /** Runs Remove or Start over on a row, with that row's buttons off meanwhile. */
  const runPromoAction = async (p: PromoWorkItem, action: (promo: PromoRef) => Promise<boolean>) => {
    setActingOn(p.releaseQueueId);
    try {
      await action(p);
    } finally {
      setActingOn(null);
    }
    // Refresh even after a failure: the usual cause is a list that is out of date.
    loadAll();
  };

  const verificationItems = useMemo(
    () => promoItems.filter((p) => p.section === "verification"),
    [promoItems]
  );
  const manualItems = useMemo(
    () => promoItems.filter((p) => p.section === "manual"),
    [promoItems]
  );

  // When pendingExpand matches a row that has now appeared in manualItems,
  // expand it and scroll it into view, then clear the pending flag.
  useEffect(() => {
    if (pendingExpand == null) return;
    const found = manualItems.find((m) => m.releaseQueueId === pendingExpand);
    if (!found) return;
    setExpandedRowId(pendingExpand);
    const ref = manualRowRefs.current.get(pendingExpand);
    ref?.scrollIntoView({ behavior: "smooth", block: "center" });
    setPendingExpand(null);
  }, [manualItems, pendingExpand]);

  // Different files renamed to the same release name for the same date
  // overwrite each other in the automation folder. This used to be visible
  // only on the Activity page; it belongs where the operator looks, in time
  // to act. The rule (and why it no longer cries wolf) is in shared/history.
  const releaseCollisions = useMemo(
    () => findReleaseCollisions(recentHistoryJobs, profiles),
    [recentHistoryJobs, profiles]
  );

  // Map date → programs for fast cell lookup
  const dayMap = useMemo(() => {
    const m = new Map<string, CalendarDay["programs"]>();
    for (const d of calendarDays) m.set(d.date, d.programs);
    return m;
  }, [calendarDays]);

  // Last-report timestamp per profile (latest createdAt wins)
  const lastReportByProfile = useMemo(() => {
    const m = new Map<number, IReport>();
    for (const r of reports) {
      if (r.profileId == null) continue;
      const existing = m.get(r.profileId);
      if (!existing || new Date(r.createdAt) > new Date(existing.createdAt)) {
        m.set(r.profileId, r);
      }
    }
    return m;
  }, [reports]);

  // ── Styles ────────────────────────────────────────────────────────────────
  const containerStyle: React.CSSProperties = {
    padding: "16px 0 0",
    display: "flex",
    flexDirection: "column",
    gap: "12px",
  };

  const weekGridStyle: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(7, 1fr)",
    gap: "8px",
  };

  const dayCellStyle = (isToday: boolean): React.CSSProperties => ({
    // Today is marked by an ink frame and the inset well, not a colour:
    // colour on this page only ever means state.
    border: `1px solid ${isToday ? colors.ink.darkest : colors.ink.faint}`,
    borderRadius: tokens.borderRadius.sm,
    padding: "10px",
    minHeight: "100px",
    cursor: "pointer",
    backgroundColor: isToday ? colors.background.tertiary : "transparent",
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    transition: "transform 120ms ease",
  });

  // Lists are rows ruled off by hairlines, not a stack of rounded boxes.
  const listRowStyle: React.CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "9px 2px",
    borderBottom: `1px solid ${colors.ink.faint}`,
    gap: "12px",
  };

  // Section legends inside a panel: the label face, like engraving.
  const sectionTitleStyle: React.CSSProperties = {
    fontFamily: tokens.fontFamily.label,
    fontSize: "13px",
    fontWeight: tokens.fontWeight.semibold,
    letterSpacing: tokens.letterSpacing.wide,
    textTransform: "uppercase",
    color: colors.ink.medium,
    margin: 0,
  };

  const countStyle: React.CSSProperties = {
    fontFamily: tokens.fontFamily.mono,
    fontSize: "12px",
    color: colors.ink.light,
  };

  // An inset well: one step darker than the panel it sits in.
  const wellStyle: React.CSSProperties = {
    backgroundColor: colors.background.tertiary,
    border: `1px solid ${colors.ink.faint}`,
    borderRadius: tokens.borderRadius.sm,
  };

  const emptyStyle: React.CSSProperties = {
    padding: "16px",
    color: colors.ink.light,
    fontStyle: "italic",
    textAlign: "center",
  };

  const todayIso = fmtIsoDate(new Date());

  return (
    <>
      <Header
        title="To Do"
        subtitle={`Next 7 days: ${fmtDayLabel(weekStart)} — ${fmtDayLabel(weekEnd)}`}
        actions={
          <Button variant="ghost" size="sm" onClick={loadAll}>
            Refresh
          </Button>
        }
      />

      <div style={containerStyle}>
        {/* ── Mission Control ────────────────────────────────────────── */}
        <MissionControl
          onNavigate={onNavigate}
          onOpenDayDetails={() => setSelectedDay(new Date())}
          onApproveVerify={async (releaseQueueId) => {
            setActingOn(releaseQueueId);
            const r = await window.bridgeApi.approvePromo(releaseQueueId);
            setActingOn(null);
            if (!r.success) alert(`Approve failed: ${r.error || "unknown"}`);
            loadAll();
          }}
          onScrollToManualRow={(releaseQueueId) => {
            setExpandedRowId(releaseQueueId);
            const ref = manualRowRefs.current.get(releaseQueueId);
            ref?.scrollIntoView({ behavior: "smooth", block: "center" });
          }}
        />

        {/* ── Weather status card ──────────────────────────────────────────
            Compact current-daypart recorder status. Uses weatherGetStatus's
            result only; when that failed (weatherStatus === null) the card
            still renders with just the link — weather problems must never
            take down the To-Do dashboard. */}
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
              <h3 style={{ ...sectionTitleStyle, whiteSpace: "nowrap" }}>
                Weather{weatherStatus ? ` — ${weatherStatus.daypart.label}` : ""}
              </h3>
              {weatherStatus &&
                (weatherStatus.delivery ? (
                  <StatusLamp
                    lamp={lampForDelivery("delivered")}
                    label={`Recorded ${new Date(weatherStatus.delivery.deliveredAt).toLocaleTimeString(undefined, {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}`}
                  />
                ) : (
                  <StatusLamp lamp={lampForDelivery("missing")} label="Not yet recorded" />
                ))}
            </div>
            <Button variant="secondary" size="sm" onClick={() => onNavigate("/weather")}>
              Open Weather
            </Button>
          </div>
        </Card>

        {/* ── Card 1: This Week ────────────────────────────────────────── */}
        <Card>
          <h3 style={{ ...sectionTitleStyle, marginBottom: "12px" }}>This Week</h3>
          <div style={weekGridStyle}>
            {weekDays.map((d) => {
              const iso = fmtIsoDate(d);
              const all = dayMap.get(iso) || [];
              const dayOfWeek = String(d.getDay()); // "0"=Sun … "6"=Sat
              const isToday = iso === todayIso;
              // Past days can't receive their file anymore — a missing dot
              // there is a confirmed miss, not a wait.
              const isPastDay = iso < todayIso;

              // EXPECTED programs/promos are driven by profile schedules —
              // NOT by release-queue rows. WHY: the release queue can contain
              // many accumulated promo entries (one per airdate across the
              // whole rotation) that don't map 1:1 to "what's expected today".
              // A show that airs Tuesday with a promo should count as 1 promo
              // on Tuesday, full stop — no matter how many promo rows sit in
              // the queue.
              const expectedProgramProfiles = profiles.filter(
                (p) => p.active && p.schedule?.enabled && p.schedule.daySchedule?.[dayOfWeek]
              );
              const expectedPromoProfiles = expectedProgramProfiles.filter(
                (p) => p.promo?.enabled
              );

              // Ready / scheduled / error are determined by matching release-queue
              // rows for *this exact day* back to the expected profile set.
              const programRowsByProfile = new Map<number, typeof all>();
              const promoRowsByProfile = new Map<number, typeof all>();
              for (const row of all) {
                const bucket = row.isPromo ? promoRowsByProfile : programRowsByProfile;
                const list = bucket.get(row.profileId) || [];
                list.push(row);
                bucket.set(row.profileId, list);
              }

              // WHY union (schedule ∪ actual rows): a file whose parsed airdate
              // lands on a day the profile isn't scheduled (date-shifted
              // filenames — e.g. a Sunday-dated file for a show the station airs
              // Saturday night) must still be visible. Reality beats expectation:
              // schedule-only profiles show a hollow "no file yet" dot; row-only
              // profiles show the row's real status.
              const programProfileIds = dayProfileIds(
                expectedProgramProfiles.map((p) => p.id),
                programRowsByProfile
              );
              const promoProfileIds = dayProfileIds(
                expectedPromoProfiles.map((p) => p.id),
                promoRowsByProfile
              );

              // Latest-row-wins reduction (see dayStatusSummary.ts for WHY —
              // stale failed/retried rows must not misreport the current state).
              const progCounts = summarizeDayStatuses(programProfileIds, programRowsByProfile);
              const promoCounts = summarizeDayStatuses(promoProfileIds, promoRowsByProfile);

              // One lamp per show, straight from the shared mapping, so a
              // lamp here means exactly what it means everywhere else.
              const lamps = (state: string, count: number, keyPrefix: string) =>
                Array.from({ length: count }).map((_, i) => (
                  <StatusLamp
                    key={`${keyPrefix}${i}`}
                    dotOnly
                    lamp={lampForDelivery(state, { pastDay: isPastDay, futureDay: iso > todayIso })}
                  />
                ));

              const categoryRow = (
                label: string,
                count: number,
                c: { released: number; scheduled: number; error: number; missing: number },
              ) => (
                <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px" }}>
                  <span style={{ color: colors.ink.medium, flexShrink: 0, fontFamily: tokens.fontFamily.mono }}>
                    {count} {label}
                  </span>
                  <div style={{ display: "flex", gap: "4px", marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end" }}>
                    {lamps("released", c.released, "r")}
                    {lamps("scheduled", c.scheduled, "s")}
                    {lamps("error", c.error, "e")}
                    {/* "Expected, nothing in": amber while the day can still
                        deliver, red once it has passed and the miss is final. */}
                    {lamps("missing", c.missing, "m")}
                  </div>
                </div>
              );

              return (
                <div
                  key={iso}
                  style={dayCellStyle(isToday)}
                  onClick={() => setSelectedDay(d)}
                  onMouseEnter={(e) => (e.currentTarget.style.transform = "translateY(-2px)")}
                  onMouseLeave={(e) => (e.currentTarget.style.transform = "translateY(0)")}
                >
                  <div style={{ ...sectionTitleStyle, fontSize: "11px" }}>
                    {d.toLocaleDateString(undefined, { weekday: "short" })}
                  </div>
                  <div style={{ fontFamily: tokens.fontFamily.mono, fontSize: "22px", fontWeight: 600, lineHeight: 1.1, color: colors.ink.darkest }}>
                    {d.getDate()}
                  </div>
                  {programProfileIds.length === 0 && promoProfileIds.length === 0 ? (
                    <div style={{ fontSize: "12px", color: "var(--ink-light)", fontStyle: "italic", marginTop: "auto" }}>
                      nothing scheduled
                    </div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "4px", marginTop: "auto" }}>
                      {programProfileIds.length > 0 && categoryRow(
                        programProfileIds.length === 1 ? "program" : "programs",
                        programProfileIds.length,
                        progCounts,
                      )}
                      {promoProfileIds.length > 0 && categoryRow(
                        promoProfileIds.length === 1 ? "promo" : "promos",
                        promoProfileIds.length,
                        promoCounts,
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>

        {/* ── Stranded holding files ────────────────────────────────────────
            WHY a To-Do card: a deleted pending queue row leaves its file in
            holding with nothing scheduled to release it — the show silently
            never airs. The hourly audit only wrote log warnings; this puts
            the problem where the operator actually looks, with a 1-click fix. */}
        {holdingOrphans.length > 0 && (
          <Card>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "12px" }}>
              <h3 style={{ ...sectionTitleStyle, display: "flex", alignItems: "center", gap: "8px" }}>
                <StatusLamp dotOnly lamp={{ lamp: "amber", word: "Needs attention" }} />
                Stranded Files in Holding
              </h3>
              <span style={countStyle}>
                {holdingOrphans.length} {holdingOrphans.length === 1 ? "file" : "files"}
              </span>
            </div>
            <div style={{ fontSize: "13px", color: colors.ink.medium, marginBottom: "10px" }}>
              These files sit in the holding folder but nothing is scheduled to release them
              (their queue entry was removed — e.g. by a retry or cleanup action). Re-queue puts
              them back on their profile's release schedule; past-due files release within a
              minute. Files you no longer need can be deleted in Settings → Holding.
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              {holdingOrphans.map((o) => (
                <div key={o.filePath} style={listRowStyle}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 600, color: colors.ink.darkest, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {o.filename}
                    </div>
                    <div style={{ fontSize: "12px", color: colors.ink.medium }}>
                      {(o.sizeBytes / (1024 * 1024)).toFixed(1)} MB
                      {o.parsedAirdate && ` · airdate ${o.parsedAirdate}`}
                      {o.matchedProfileName
                        ? ` · ${o.matchedProfileName}`
                        : o.isPromoFile
                          ? " · promo file — re-process from the profile's Promo tab, or delete"
                          : " · no active profile's holding template matches"}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "8px", flexShrink: 0 }}>
                    {o.matchedProfileId != null && !o.isPromoFile && (
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={requeueing === o.filePath}
                        onClick={async () => {
                          setRequeueing(o.filePath);
                          try {
                            const r = await window.bridgeApi.requeueOrphan(o.filePath);
                            if (!r.success) {
                              alert(`Re-queue failed: ${r.error || "unknown"}`);
                            }
                          } finally {
                            setRequeueing(null);
                          }
                          loadAll();
                        }}
                      >
                        Re-queue
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={requeueing === `del:${o.filePath}`}
                      onClick={async () => {
                        // WHY confirm: deletion is the only unrecoverable action
                        // on this card — the audio file itself is removed.
                        const confirm = await window.bridgeApi.showMessage({
                          type: "question",
                          title: "Delete stranded file",
                          message: `Permanently delete ${o.filename} (${(o.sizeBytes / (1024 * 1024)).toFixed(1)} MB) from the holding folder?`,
                          buttons: ["Cancel", "Delete"],
                        });
                        if (!confirm.success || confirm.data !== 1) return;
                        setRequeueing(`del:${o.filePath}`);
                        try {
                          const r = await window.bridgeApi.deleteHoldingFiles([o.filePath]);
                          if (!r.success) {
                            alert(`Delete failed: ${r.error || "unknown"}`);
                          }
                        } finally {
                          setRequeueing(null);
                        }
                        loadAll();
                      }}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        {releaseCollisions.length > 0 && (
          <Card>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
              <h3 style={{ ...sectionTitleStyle, display: "flex", alignItems: "center", gap: "8px" }}>
                <StatusLamp dotOnly lamp={{ lamp: "amber", word: "Needs attention" }} />
                Release Name Clash
              </h3>
              <Button variant="ghost" size="sm" onClick={() => onNavigate("/history")}>
                Open History
              </Button>
            </div>
            <div style={{ fontSize: "13px", color: colors.ink.medium, margin: "8px 0" }}>
              Different files are being renamed to the same release name for the same date, so one
              overwrites the other in the automation folder. Give each show its own release name on
              its Metadata tab.
            </div>
            {releaseCollisions.map((c) => (
              <div
                key={`${c.releaseName}-${c.fileDate}`}
                style={{ fontFamily: tokens.fontFamily.mono, fontSize: "12px", color: colors.ink.darkest, padding: "2px 0" }}
              >
                {c.releaseName}
                {c.fileDate ? ` (${c.fileDate})` : ""}: {Array.from(new Set(c.jobs.map((j) => j.profileName))).join(", ")}
              </div>
            ))}
          </Card>
        )}

        {/* ── Card 2: Promos Awaiting Verification ─────────────────────── */}
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "12px" }}>
            <h3 style={sectionTitleStyle}>Promos Awaiting Verification</h3>
            <span style={countStyle}>
              {verificationItems.length}{" "}
              {verificationItems.length === 1 ? "item" : "items"}
            </span>
          </div>
          {/* Auto-approve recommendation banners — one per profile whose
              clean-approval streak crossed the threshold. */}
          {Array.from(
            new Map(
              verificationItems
                .filter((p) => p.recommendAutoApprove)
                .map((p) => [p.profileId, p])
            ).values()
          ).map((p) => (
            <div
              key={`rec-${p.profileId}`}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "12px",
                flexWrap: "wrap",
                padding: "10px 12px",
                marginBottom: "10px",
                // A suggestion, not a state: an inset well with no colour.
                ...wellStyle,
                fontSize: "13px",
                color: colors.ink.darkest,
              }}
            >
              <span style={{ flex: 1, minWidth: "240px" }}>
                Auto-tag has been correct <strong>{p.verifiedStreak}</strong> times in a row for{" "}
                <strong>{p.profileName}</strong>. Switch it to auto-approve so promos release
                without manual verification?
              </span>
              <Button
                variant="primary"
                size="sm"
                loading={switchingProfileId === p.profileId}
                onClick={async () => {
                  const profile = profiles.find((pr) => pr.id === p.profileId);
                  if (!profile?.promo?.tagMix) {
                    alert("Profile not loaded — try again in a moment.");
                    return;
                  }
                  setSwitchingProfileId(p.profileId);
                  try {
                    const updated = {
                      ...profile,
                      promo: {
                        ...profile.promo,
                        tagMix: { ...profile.promo.tagMix, autoApprove: true },
                      },
                    };
                    const r = await window.bridgeApi.saveProfile(updated);
                    if (!r.success) {
                      toast({
                        type: "error",
                        title: "Could not switch to auto-approve",
                        message: r.error || "The profile could not be saved.",
                      });
                      return;
                    }
                    // The promos already waiting were mixed by the same
                    // tagging the operator has just said they trust, so
                    // approve them too. Ones the check flagged stay: auto-
                    // approve itself would hold those for a person.
                    const done = await window.bridgeApi.approveWaitingPromos(p.profileId);
                    toast(autoApproveSwitchedToast(p.profileName, done.success ? done.data : undefined));
                  } finally {
                    setSwitchingProfileId(null);
                  }
                  loadAll();
                }}
              >
                Switch to auto-approve
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={async () => {
                  await window.bridgeApi.dismissAutoApproveRecommendation(p.profileId);
                  loadAll();
                }}
              >
                Not now
              </Button>
            </div>
          ))}
          {verificationItems.length === 0 ? (
            <div style={emptyStyle}>No tagged promos awaiting approval.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column" }}>
              {verificationItems.map((p) => {
                // WHY a compact inline audio button instead of expand-to-player:
                // operators verify many promos in a row. The Play/Pause control
                // now lives in the same flex cluster as Reject/Approve so the
                // mouse doesn't traverse the full row width between actions.
                return (
                  <div
                    key={p.releaseQueueId}
                    style={{ display: "flex", flexDirection: "column" }}
                  >
                    {/* WHY wrap with a minimum name width: on a narrow window the
                        buttons squeezed the name to nothing, and nobody should
                        approve or remove a promo they cannot identify. */}
                    <div style={{ ...listRowStyle, flexWrap: "wrap" }}>
                      <div style={{ minWidth: 0, flex: "1 1 260px" }}>
                        <div style={{ fontWeight: 500, color: colors.ink.darkest, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.filename}</div>
                        <div style={{ fontSize: "12px", color: colors.ink.medium, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {p.profileName}
                          {p.airdate && ` · airs ${p.airdate}`}
                        </div>
                      </div>
                      {/* WHY a distinct pill: a flagged promo is not routine
                          verification — the automated check found something
                          specific, listed under the row. */}
                      {(p.reviewFlags?.length ?? 0) > 0 ? (
                        // A state: the check found something, so it gets the
                        // amber lamp. "Auto-tagged" is routine, so a plain tag.
                        <StatusLamp lamp={lampForDelivery("awaiting_verification")} label="Held by auto-check" />
                      ) : (
                        <Pill color={colors.ink.medium}>Auto-tagged</Pill>
                      )}
                      {/* WHY show the streak on every row: it tells the operator
                          how much trust this show's auto-tagger has earned and
                          that a Reject will reset it. */}
                      {(p.verifiedStreak ?? 0) > 0 && (
                        <Pill color={colors.ink.medium}>
                          {p.verifiedStreak}✓ in a row
                        </Pill>
                      )}
                      <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                        <CompactAudioButton
                          path={p.taggedFilePath ?? p.filePath}
                          onFileMissing={loadAll}
                        />
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={actingOn === p.releaseQueueId}
                          title="Run this promo again from its source file with the show's current settings"
                          onClick={() => runPromoAction(p, restartPromo)}
                        >
                          Start over
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={actingOn === p.releaseQueueId}
                          title="Take this promo out without releasing it"
                          onClick={() => runPromoAction(p, removePromo)}
                        >
                          Remove
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={actingOn === p.releaseQueueId}
                          title="Discard this mix and place the tag by hand"
                          onClick={async () => {
                            setActingOn(p.releaseQueueId);
                            const r = await window.bridgeApi.rejectPromo(p.releaseQueueId);
                            setActingOn(null);
                            if (!r.success && r.data?.originalMissing) {
                              // There is nothing to tag by hand, so offer the
                              // one thing that can still be done with it.
                              await removePromo(p, r.error);
                            } else if (!r.success) {
                              alert(`Reject failed: ${r.error || "unknown"}`);
                            } else {
                              // Auto-expand the row in the manual section after refresh
                              setPendingExpand(p.releaseQueueId);
                            }
                            loadAll();
                          }}
                        >
                          Reject
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={actingOn === p.releaseQueueId}
                          onClick={async () => {
                            setActingOn(p.releaseQueueId);
                            const r = await window.bridgeApi.approvePromo(p.releaseQueueId);
                            setActingOn(null);
                            if (!r.success) alert(`Approve failed: ${r.error || "unknown"}`);
                            loadAll();
                          }}
                        >
                          Approve
                        </Button>
                      </div>
                    </div>
                    {/* Why the automated review held this promo. Plain list so
                        the operator knows what to listen for before approving. */}
                    {(p.reviewFlags?.length ?? 0) > 0 && (
                      <ul
                        data-testid={`review-flags-${p.releaseQueueId}`}
                        style={{
                          margin: "0 0 10px",
                          padding: "8px 12px 8px 28px",
                          fontSize: "12px",
                          lineHeight: 1.5,
                          color: colors.ink.dark,
                          // The reasons sit in a well marked amber: this is
                          // what the operator should listen for.
                          backgroundColor: colors.background.tertiary,
                          borderLeft: `3px solid ${colors.semantic.warning}`,
                        }}
                      >
                        {p.reviewFlags!.map((flag, i) => (
                          <li key={i}>{flag}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* ── Card 3: Promos Needing Manual Tags ──────────────────────── */}
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "12px" }}>
            <h3 style={sectionTitleStyle}>Promos Needing Tags</h3>
            <span style={countStyle}>
              {manualItems.length} {manualItems.length === 1 ? "item" : "items"}
            </span>
          </div>
          {manualItems.length === 0 ? (
            <div style={emptyStyle}>All promos are tagged.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column" }}>
              {manualItems.map((p) => {
                const isOpen = expandedRowId === p.releaseQueueId;
                const profile = profiles.find((pf) => pf.id === p.profileId);
                const tagMix = profile?.promo?.tagMix;
                const cueSec = cueByRow[p.releaseQueueId];
                const hasCue = typeof cueSec === "number" && cueSec >= 0;
                return (
                  <div
                    key={p.releaseQueueId}
                    ref={(el) => {
                      if (el) {
                        manualRowRefs.current.set(p.releaseQueueId, el);
                      } else {
                        manualRowRefs.current.delete(p.releaseQueueId);
                      }
                    }}
                    style={{ display: "flex", flexDirection: "column", gap: "8px" }}
                  >
                    <div style={{ ...listRowStyle, flexWrap: "wrap" }}>
                      <div style={{ minWidth: 0, flex: "1 1 260px" }}>
                        <div style={{ fontWeight: 600, color: colors.ink.darkest, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {p.filename}
                        </div>
                        <div style={{ fontSize: "12px", color: colors.ink.medium, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {p.profileName}
                          {p.airdate && ` · airs ${p.airdate}`}
                        </div>
                      </div>
                      {hasCue ? (
                        <Pill color={colors.ink.medium}>{`Cue @ ${cueSec.toFixed(1)}s`}</Pill>
                      ) : (
                        <StatusLamp lamp={lampForDelivery("manual_pending")} label="Needs cue" />
                      )}
                      <div style={{ display: "flex", gap: "6px" }}>
                        <Button
                          variant={isOpen ? "primary" : "secondary"}
                          size="sm"
                          onClick={() =>
                            setExpandedRowId(isOpen ? null : p.releaseQueueId)
                          }
                        >
                          {isOpen ? "Hide" : "Place Cue"}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onNavigate(`/profiles/${p.profileId}`)}
                        >
                          Open Tab
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={actingOn === p.releaseQueueId}
                          title="Run this promo again from its source file with the show's current settings"
                          onClick={() => runPromoAction(p, restartPromo)}
                        >
                          Start over
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={actingOn === p.releaseQueueId}
                          title="Take this promo out without releasing it"
                          onClick={() => runPromoAction(p, removePromo)}
                        >
                          Remove
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={actingOn === p.releaseQueueId}
                          onClick={async () => {
                            setActingOn(p.releaseQueueId);
                            const r = await window.bridgeApi.markManualReady(p.releaseQueueId);
                            setActingOn(null);
                            if (!r.success) alert(`Mark ready failed: ${r.error || "unknown"}`);
                            loadAll();
                          }}
                        >
                          Skip & Approve
                        </Button>
                      </div>
                    </div>
                    {isOpen && (
                      <div
                        style={{
                          padding: "10px 12px",
                          margin: "8px 0",
                          ...wellStyle,
                          display: "flex",
                          flexDirection: "column",
                          gap: "8px",
                        }}
                      >
                        {!tagMix?.tagFile ? (
                          <div style={{ fontSize: "12px", color: colors.ink.light }}>
                            This profile has no tag file configured. Open the profile
                            tab to set one before placing a cue.
                          </div>
                        ) : (
                          <>
                            <PromoWaveformVisualizer
                              promoFile={p.filePath}
                              tagFile={tagMix.tagFile}
                              insertionSec={cueSec ?? 0}
                              duckAttackMs={tagMix.mixing.duckAttackMs}
                              duckReleaseMs={tagMix.mixing.duckReleaseMs}
                              duckLevelDb={tagMix.mixing.duckLevelDb}
                              tagGainDb={tagMix.mixing.tagGainDb}
                              onInsertionChange={(sec) =>
                                setCueByRow((prev) => ({
                                  ...prev,
                                  [p.releaseQueueId]: sec,
                                }))
                              }
                            />
                            <div
                              style={{
                                display: "flex",
                                justifyContent: "flex-end",
                                gap: "6px",
                              }}
                            >
                              <Button
                                variant="primary"
                                size="sm"
                                disabled={!hasCue || actingOn === p.releaseQueueId}
                                onClick={async () => {
                                  setActingOn(p.releaseQueueId);
                                  const r = await window.bridgeApi.applyManualTagAndApprove(
                                    p.releaseQueueId,
                                    cueSec
                                  );
                                  setActingOn(null);
                                  if (!r.success) {
                                    alert(`Apply failed: ${r.error || "unknown"}`);
                                  } else {
                                    setExpandedRowId(null);
                                    setCueByRow((prev) => {
                                      const next = { ...prev };
                                      delete next[p.releaseQueueId];
                                      return next;
                                    });
                                  }
                                  loadAll();
                                }}
                              >
                                {hasCue
                                  ? `Apply tag @ ${cueSec.toFixed(1)}s & Approve`
                                  : "Hold on the waveform to place the tag"}
                              </Button>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* ── Card 3: Reports ──────────────────────────────────────────── */}
        {/* Collapsed by default — the list enumerates every profile and gets long.
            Users open it only when they're actively hunting down a stale report. */}
        <Card title="Reports (experimental)" collapsible defaultExpanded={false}>
          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "12px" }}>
            <Button variant="ghost" size="sm" onClick={() => onNavigate("/reports")}>
              Open Reports →
            </Button>
          </div>
          {profiles.length === 0 ? (
            <div style={emptyStyle}>No active profiles.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column" }}>
              {profiles.map((profile) => {
                const last = lastReportByProfile.get(profile.id);
                const stale = !last || daysAgo(last.createdAt) > REPORT_STALE_DAYS;
                return (
                  <div key={profile.id} style={listRowStyle}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 500, color: colors.ink.darkest }}>{profile.name}</div>
                      <div
                        style={{
                          fontSize: "12px",
                          // Overdue wants a look (amber); it is not a failure.
                          color: stale ? colors.semantic.warning : colors.ink.medium,
                        }}
                      >
                        {last
                          ? `Last report ${daysAgo(last.createdAt)} day(s) ago (${last.reportType})`
                          : "No reports generated yet"}
                      </div>
                    </div>
                    <Button
                      variant={stale ? "primary" : "ghost"}
                      size="sm"
                      onClick={() => onNavigate("/reports")}
                    >
                      {stale ? "Generate" : "View"}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {/* Day details modal — re-uses Calendar's existing modal */}
      {selectedDay && (
        <DayDetailsModal
          isOpen={true}
          onClose={() => setSelectedDay(null)}
          date={selectedDay}
          profiles={profiles}
          calendarPrograms={dayMap.get(fmtIsoDate(selectedDay)) || []}
          onChanged={loadAll}
        />
      )}
    </>
  );
};
