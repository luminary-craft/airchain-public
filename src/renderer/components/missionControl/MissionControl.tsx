/**
 * MissionControl — top-level container for the To Do page.
 *
 * Owns the polling intervals (2s for engine, 30s for today, 5s for the activity
 * strip) and passes data down to TodayHalf and EngineHalf. The card itself
 * provides the collapsible two-column layout; RecentActivityStrip renders below
 * it and stays visible when collapsed.
 */
import React, { useCallback, useEffect, useState } from "react";
import { Card, Button } from "../index";
import { TodayHalf } from "./TodayHalf";
import { EngineHalf } from "./EngineHalf";
import { RecentActivityStrip } from "./RecentActivityStrip";
import { useTheme } from "../../theme";
import { StatusLamp } from "../ui/StatusLamp";
import { Readout, ReadoutRow } from "../ui/Readout";
import { lampForActivity, type Lamp } from "../../theme/statusColors";
import { summarizeLineup } from "../../../shared/dayStatusSummary";
import type {
  ActivityEvent,
  ProfileActivityStatus,
  TodayLineupResponse,
} from "../../../shared/types";

interface EngineStatusFull {
  running: boolean;
  paused: boolean;
  activeWatchers: number;
  activePollers: number;
  pollingCount: number;
  queueLength: number;
  processingCount: number;
}

interface MissionControlProps {
  onNavigate: (path: string) => void;
  onOpenDayDetails: () => void;
  onApproveVerify: (releaseQueueId: number) => void;
  onScrollToManualRow: (releaseQueueId: number) => void;
}

const formatTodayLabel = (): string => {
  const d = new Date();
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
};

/**
 * The engine's overall lamp, from the same mapping the per-show rows use.
 *
 * WHY idle is unlit, not green: green means a file went to air, and nothing
 * else. A green "idle" beside the lineup made the whole card read as
 * "everything delivered" when it only meant "the engine is not busy".
 */
const engineLampFor = (status: EngineStatusFull | null): { lamp: Lamp; label: string } => {
  if (!status) return { lamp: { lamp: "off", word: "Engine" }, label: "Engine …" };
  if (status.paused) return { lamp: lampForActivity("paused"), label: "Engine paused" };
  if (status.pollingCount > 0) return { lamp: lampForActivity("downloading"), label: "Downloading" };
  if (status.processingCount > 0) return { lamp: lampForActivity("processing"), label: "Processing" };
  return { lamp: lampForActivity("idle"), label: "Engine idle" };
};

export const MissionControl: React.FC<MissionControlProps> = ({
  onNavigate,
  onOpenDayDetails,
  onApproveVerify,
  onScrollToManualRow,
}) => {
  const [today, setToday] = useState<TodayLineupResponse | null>(null);
  const [engineStatus, setEngineStatus] = useState<EngineStatusFull | null>(null);
  const [profileStatuses, setProfileStatuses] = useState<ProfileActivityStatus[]>([]);
  const [recentActivity, setRecentActivity] = useState<ActivityEvent[]>([]);

  // The Today card is a quick-glance panel above the real work (promo
  // verification), so it DEFAULTS collapsed and expands on demand. The choice
  // is remembered across sessions; only an explicit "0" keeps it expanded.
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem("missionControl.collapsed") !== "0";
  });
  const toggleCollapsed = () =>
    setCollapsed((v) => {
      const next = !v;
      try {
        window.localStorage.setItem("missionControl.collapsed", next ? "1" : "0");
      } catch {
        // localStorage can throw in locked-down environments — ignore, the
        // toggle still works for the current session.
      }
      return next;
    });

  // Stack the two halves on narrow viewports. Inline styles can't host media
  // queries, so we listen to a matchMedia signal and switch grid templates.
  // Threshold 800px chosen to match the practical width where the two-column
  // layout starts crowding (per spec: "two-column on wide viewports, stacked
  // on narrow").
  const [stacked, setStacked] = useState(() =>
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(max-width: 800px)").matches
      : false,
  );
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(max-width: 800px)");
    const handler = (e: MediaQueryListEvent) => setStacked(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  const loadTodayLineup = useCallback(async () => {
    const r = await window.bridgeApi.getTodayLineup();
    if (r.success && r.data) setToday(r.data);
  }, []);

  const loadEnginePulse = useCallback(async () => {
    const [statusRes, profilesRes] = await Promise.all([
      window.bridgeApi.getEngineStatus(),
      window.bridgeApi.getProfileActivityStatus(),
    ]);
    if (statusRes.success && statusRes.data) setEngineStatus(statusRes.data);
    if (profilesRes.success && profilesRes.data) setProfileStatuses(profilesRes.data);
  }, []);

  const loadActivity = useCallback(async () => {
    const r = await window.bridgeApi.getRecentActivity();
    if (r.success && r.data) setRecentActivity(r.data);
  }, []);

  // Polling effects below: fetch once immediately, then on an interval. The
  // set-state-in-effect rule flags the immediate call, but every setState in
  // these loaders happens after an await (async IPC round-trip), so nothing is
  // synchronous within the effect body — this is the standard polling pattern.

  // Today: 30s rhythm — calendar/queue data changes slowly
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- setState only after await; see note above
    loadTodayLineup();
    const t = setInterval(loadTodayLineup, 30_000);
    return () => clearInterval(t);
  }, [loadTodayLineup]);

  // Engine pulse: 2s rhythm — engine state changes fast
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- setState only after await; see note above
    loadEnginePulse();
    const t = setInterval(loadEnginePulse, 2_000);
    return () => clearInterval(t);
  }, [loadEnginePulse]);

  // Activity strip: steady 5s rhythm. It's always visible now (its own strip
  // outside the collapsible card), so keep it reasonably fresh without the old
  // expanded/collapsed dual cadence.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- setState only after await; see note above
    loadActivity();
    const t = setInterval(loadActivity, 5_000);
    return () => clearInterval(t);
  }, [loadActivity]);

  const handleToggleEngine = async () => {
    if (engineStatus?.paused) {
      await window.bridgeApi.resumeEngine();
    } else {
      await window.bridgeApi.pauseEngine();
    }
    loadEnginePulse();
  };

  const { colors, tokens } = useTheme();
  const engineLamp = engineLampFor(engineStatus);
  // The big numbers and the headline, from the SAME response the rows below
  // are drawn from, so they cannot disagree with them.
  const summary = summarizeLineup(today);

  // Glance-summary counts for the collapsed strip — computed from data already
  // loaded for the expanded panes, so collapsing costs nothing.
  const totalPrograms = today?.programs.length ?? 0;
  const totalPromos = today?.promos.length ?? 0;
  const needsAttention = today
    ? today.programs.filter((e) => e.needsAttention != null).length +
      today.promos.filter((e) => e.needsAttention != null).length
    : 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      {/* Readable from across the room: is today covered, and does anything
          need you? The headline only appears when the answer is yes. */}
      {summary.needsAttention > 0 && (
        <div
          role="status"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "12px",
            padding: "12px 16px",
            backgroundColor: colors.semantic.warning,
            // Dark ink on amber in both modes: amber is light enough that
            // light text on it fails contrast.
            color: "#17181a",
            fontFamily: tokens.fontFamily.label,
            fontSize: "22px",
            fontWeight: tokens.fontWeight.bold,
            letterSpacing: "0.08em",
            textTransform: "uppercase",
            lineHeight: 1.1,
          }}
        >
          {summary.needsAttention} {summary.needsAttention === 1 ? "item needs" : "items need"} you
        </div>
      )}
      <ReadoutRow>
        <Readout label="Released" value={today ? summary.released : null} tone="green" />
        <Readout label="Held" value={today ? summary.held : null} tone="blue" />
        <Readout label="Not in" value={today ? summary.notIn : null} tone="amber" />
      </ReadoutRow>
    <Card padding="sm">
      {/* Title row. The title itself is the collapse toggle so the whole card
          can shrink to a one-line glance strip. */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: collapsed ? "0" : "10px",
          gap: "12px",
        }}
      >
        <div
          role="button"
          tabIndex={0}
          aria-expanded={!collapsed}
          onClick={toggleCollapsed}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              toggleCollapsed();
            }
          }}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",
            cursor: "pointer",
            userSelect: "none",
            minWidth: 0,
          }}
          title={collapsed ? "Expand Mission Control" : "Collapse Mission Control"}
        >
          <span
            style={{
              display: "inline-block",
              fontSize: "11px",
              color: colors.ink.medium,
              transform: collapsed ? "rotate(0deg)" : "rotate(90deg)",
              transition: "transform 120ms ease",
            }}
          >
            ▶
          </span>
          <span style={{ fontFamily: tokens.fontFamily.label, fontSize: "14px", color: colors.ink.darkest, fontWeight: 600, textTransform: "uppercase", letterSpacing: tokens.letterSpacing.wide, whiteSpace: "nowrap" }}>
            Today · {formatTodayLabel()}
          </span>
          {/* When collapsed, fold the essentials inline so the single line is
              genuinely useful at a glance. */}
          {collapsed && (
            <span style={{ fontSize: "13px", color: colors.ink.medium, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              · {totalPrograms} {totalPrograms === 1 ? "program" : "programs"}
              {totalPromos > 0 && ` · ${totalPromos} ${totalPromos === 1 ? "promo" : "promos"}`}
              {needsAttention > 0 && (
                <span style={{ color: colors.semantic.warning, fontWeight: 600 }}>
                  {" · "}
                  {needsAttention} need{needsAttention === 1 ? "s" : ""} attention
                </span>
              )}
            </span>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", flexShrink: 0 }}>
          <StatusLamp lamp={engineLamp.lamp} label={engineLamp.label} />
          <Button
            variant={engineStatus?.paused ? "primary" : "secondary"}
            size="sm"
            onClick={handleToggleEngine}
          >
            {engineStatus?.paused ? "Resume" : "Pause"}
          </Button>
        </div>
      </div>

      {/* Two-column body on wide; single column on narrow. Driven by the
          stacked state above, NOT by CSS media queries (inline styles can't
          host them). Hidden entirely when collapsed. */}
      {!collapsed && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: stacked
              ? "1fr"
              : "minmax(0, 1fr) 1px minmax(0, 1fr)",
            gap: "16px",
          }}
        >
          <TodayHalf
            data={today}
            onOpenDayDetails={onOpenDayDetails}
            onApproveVerify={onApproveVerify}
            onScrollToManualRow={onScrollToManualRow}
            onOpenProfile={(id) => onNavigate(`/profiles/${id}`)}
          />
          {!stacked && <div style={{ backgroundColor: colors.ink.faint }} />}
          <EngineHalf
            aggregate={engineStatus}
            profileStatuses={profileStatuses}
            onOpenProfile={(id) => onNavigate(`/profiles/${id}`)}
            onOpenActivityPage={() => onNavigate("/history")}
          />
        </div>
      )}
    </Card>

      {/* Always-on engine activity window — stays visible even when the Today
          card above is collapsed. */}
      <RecentActivityStrip
        events={recentActivity}
        onOpenActivityPage={() => onNavigate("/history")}
      />
    </div>
  );
};
