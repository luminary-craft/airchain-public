/**
 * MissionControl — EngineHalf
 *
 * Right pane of the Mission Control card. Live snapshot of engine state:
 * aggregate counts and per-profile activity grid. Receives all data as props
 * from the MissionControl container. (The recent-activity feed lives in its
 * own always-on RecentActivityStrip, not here.)
 */
import React, { useState } from "react";
import { Button } from "../ui/Button";
import type { ProfileActivityStatus } from "../../../shared/types";
import { sortProfileActivity } from "./sortProfileActivity";
import { StatusLamp } from "../ui/StatusLamp";
import { useTheme } from "../../theme";
import { lampForActivity, lampColor } from "../../theme/statusColors";

interface EngineStatusAggregate {
  activeWatchers: number;
  activePollers: number;
  pollingCount: number;
  queueLength: number;
  processingCount: number;
}

interface EngineHalfProps {
  aggregate: EngineStatusAggregate | null;
  profileStatuses: ProfileActivityStatus[];
  onOpenProfile: (profileId: number) => void;
  onOpenActivityPage: () => void;
}

// Labels are theme-independent; the colors come from the shared, theme-aware
// palette in theme/statusColors.ts (see getProfileStateColor).
const STATE_LABEL: Record<ProfileActivityStatus["state"], string> = {
  downloading: "Downloading",
  processing: "Processing",
  "polling-now": "Polling now",
  held: "Held",
  "polling-idle": "Polling",
  idle: "Idle",
  watching: "Watching",
  released: "Released",
  error: "Error",
  paused: "Paused",
};

export const EngineHalf: React.FC<EngineHalfProps> = ({
  aggregate,
  profileStatuses,
  onOpenProfile,
  onOpenActivityPage,
}) => {
  const { colors, tokens } = useTheme();
  const sortedRows = sortProfileActivity(profileStatuses);
  // WHY expand rather than navigate: clicking a row used to jump straight to
  // the profile editor, which answers "how is this configured" when the
  // question being asked is "what is it doing right now". The detail stays
  // here; navigating is still one more click away.
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const tintNumber = (value: number, criticalAboveZero: boolean): React.CSSProperties => ({
    color:
      criticalAboveZero && value > 0
        ? colors.semantic.warning
        : value > 0
          ? colors.ink.darkest
          : colors.ink.light,
    fontWeight: 700,
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      {/* Aggregate strip */}
      <div
        style={{
          fontFamily: tokens.fontFamily.mono,
          fontSize: "12px",
          color: colors.ink.medium,
          display: "flex",
          gap: "10px",
          flexWrap: "wrap",
        }}
      >
        <span>
          <span style={tintNumber(aggregate?.activeWatchers ?? 0, false)}>
            {aggregate?.activeWatchers ?? 0}
          </span>{" "}
          watcher{(aggregate?.activeWatchers ?? 0) === 1 ? "" : "s"}
        </span>
        <span>·</span>
        <span>
          <span style={tintNumber(aggregate?.activePollers ?? 0, false)}>
            {aggregate?.activePollers ?? 0}
          </span>{" "}
          poller{(aggregate?.activePollers ?? 0) === 1 ? "" : "s"}
        </span>
        <span>·</span>
        <span>
          <span style={tintNumber(aggregate?.queueLength ?? 0, true)}>
            {aggregate?.queueLength ?? 0}
          </span>{" "}
          in queue
        </span>
        <span>·</span>
        <span>
          <span style={tintNumber(aggregate?.processingCount ?? 0, true)}>
            {aggregate?.processingCount ?? 0}
          </span>{" "}
          processing
        </span>
      </div>

      {/* Per-profile activity grid */}
      {sortedRows.length === 0 ? (
        <div style={{ fontStyle: "italic", color: colors.ink.light, padding: "8px" }}>
          No active profiles.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column" }}>
          {sortedRows.map((row) => {
            const lamp = lampForActivity(row.state);
            const stateColor = lampColor(lamp.lamp, colors);
            return (
              <React.Fragment key={row.profileId}>
                <div
                  // The row expands its status — expose it as a proper button so
                  // it's keyboard-reachable, not just mouse-clickable.
                  role="button"
                  tabIndex={0}
                  aria-expanded={expandedId === row.profileId}
                  title={`Show what ${row.profileName} is doing`}
                  onClick={() =>
                    setExpandedId((cur) => (cur === row.profileId ? null : row.profileId))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setExpandedId((cur) => (cur === row.profileId ? null : row.profileId));
                    }
                  }}
                  // Inline styles can't host :hover, so mutate on enter/leave —
                  // same pattern the To Do week cells use. Gives the clickable row
                  // the affordance it was missing.
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor = colors.interactive.hover;
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = "transparent";
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    padding: "7px 2px",
                    borderBottom: `1px solid ${colors.ink.faint}`,
                    cursor: "pointer",
                    backgroundColor: "transparent",
                    transition: "background-color 120ms ease",
                  }}
                >
                  <div
                    style={{
                      minWidth: 0,
                      flex: 1,
                      fontWeight: 500,
                      color: colors.ink.darkest,
                      // Keep the list a tidy single-line grid — long names truncate
                      // rather than wrapping and shoving the pill around.
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {row.profileName}
                  </div>
                  <StatusLamp lamp={lamp} label={STATE_LABEL[row.state]} />
                  <div
                    style={{
                      fontSize: "12px",
                      color: colors.ink.medium,
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                  >
                    {row.detail}
                  </div>
                  {row.progress != null && (
                    <div
                      style={{
                        width: "60px",
                        height: "4px",
                        backgroundColor: colors.ink.faint,
                      }}
                    >
                      <div
                        style={{
                          width: `${Math.round(row.progress * 100)}%`,
                          height: "100%",
                          backgroundColor: stateColor,
                        }}
                      />
                    </div>
                  )}
                </div>
                {expandedId === row.profileId && (
                  <div
                    style={{
                      margin: "-2px 0 6px 10px",
                      padding: "8px 10px",
                      borderLeft: `2px solid ${stateColor}`,
                      fontSize: "12px",
                      color: colors.ink.medium,
                      display: "flex",
                      flexDirection: "column",
                      gap: "4px",
                    }}
                  >
                    <div>
                      <strong style={{ color: colors.ink.darkest }}>
                        {STATE_LABEL[row.state]}
                      </strong>
                      {" — "}
                      {row.detail}
                    </div>
                    {row.progress != null && <div>{Math.round(row.progress * 100)}% complete</div>}
                    {row.nextPollAt && (
                      <div>Next check: {new Date(row.nextPollAt).toLocaleString()}</div>
                    )}
                    {row.releaseTime && (
                      <div>Releases: {new Date(row.releaseTime).toLocaleString()}</div>
                    )}
                    <div>Last change: {new Date(row.lastEventAt).toLocaleTimeString()}</div>
                    <div style={{ display: "flex", gap: "8px", marginTop: "2px" }}>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={(e?: React.MouseEvent) => {
                          e?.stopPropagation();
                          onOpenProfile(row.profileId);
                        }}
                      >
                        Open profile →
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={(e?: React.MouseEvent) => {
                          e?.stopPropagation();
                          onOpenActivityPage();
                        }}
                      >
                        Recent jobs →
                      </Button>
                    </div>
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      )}

      {/* Recent jobs link */}
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <Button variant="ghost" size="sm" onClick={onOpenActivityPage}>
          Recent jobs →
        </Button>
      </div>
    </div>
  );
};
