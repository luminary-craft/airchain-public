/**
 * MissionControl — RecentActivityStrip
 *
 * A slim, always-visible window into what the engine is doing. Lives OUTSIDE
 * the collapsible Today card so it stays visible even when that card is
 * collapsed — it's the operator's ambient "is anything happening?" readout.
 *
 * Repetitive events (e.g. hourly news downloads) are collapsed via
 * groupActivityEvents so distinct activity isn't drowned out.
 */
import React from "react";
import { Button } from "../ui/Button";
import type { ActivityEvent } from "../../../shared/types";
import { groupActivityEvents, groupLabel, type ActivityGroup } from "./groupActivity";
import { useTheme, getActivityLevelColor } from "../../theme";
import type { ThemeColors } from "../../theme";

interface RecentActivityStripProps {
  events: ActivityEvent[];
  onOpenActivityPage: () => void;
}

const formatTime = (iso: string): string => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

const GroupRow: React.FC<{ g: ActivityGroup; colors: ThemeColors }> = ({ g, colors }) => (
  <div
    style={{
      display: "flex",
      alignItems: "baseline",
      gap: "8px",
      fontSize: "12px",
      lineHeight: 1.5,
      color: getActivityLevelColor(g.level, colors),
    }}
  >
    <span style={{ color: colors.ink.light, fontFamily: "'IBM Plex Mono', Consolas, monospace", flexShrink: 0 }}>
      {formatTime(g.latestAt)}
    </span>
    {g.profileName && (
      <span style={{ color: colors.ink.darkest, fontWeight: 500, flexShrink: 0 }}>
        {g.profileName}
      </span>
    )}
    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
      {g.profileName ? "· " : ""}
      {groupLabel(g)}
    </span>
    {/* Show the span of a merged run so "12 downloads" tells you when they
        started, not just when the last one landed. */}
    {g.count > 1 && (
      <span style={{ color: colors.ink.light, flexShrink: 0, whiteSpace: "nowrap" }}>
        since {formatTime(g.firstAt)}
      </span>
    )}
  </div>
);

export const RecentActivityStrip: React.FC<RecentActivityStripProps> = ({
  events,
  onOpenActivityPage,
}) => {
  const { colors, tokens } = useTheme();
  const groups = groupActivityEvents(events);

  return (
    <div
      style={{
        border: `1px solid ${colors.ink.faint}`,
        borderRadius: tokens.borderRadius.sm,
        backgroundColor: colors.background.secondary,
        padding: "10px 12px",
      }}
    >
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
        <span style={{ fontFamily: tokens.fontFamily.label, fontSize: "12px", fontWeight: 600, textTransform: "uppercase", letterSpacing: tokens.letterSpacing.wide, color: colors.ink.medium }}>
          Recent activity
        </span>
        <Button variant="ghost" size="sm" onClick={onOpenActivityPage}>
          View all →
        </Button>
      </div>

      {/* Scrollable window. Fixed max height keeps the footprint small no matter
          how busy the engine gets — grouping already compresses the common case. */}
      <div style={{ display: "flex", flexDirection: "column", gap: "2px", maxHeight: "150px", overflowY: "auto" }}>
        {groups.length === 0 ? (
          <div style={{ fontSize: "12px", color: colors.ink.light, fontStyle: "italic" }}>
            No recent activity yet.
          </div>
        ) : (
          groups.map((g) => <GroupRow key={g.key} g={g} colors={colors} />)
        )}
      </div>
    </div>
  );
};
