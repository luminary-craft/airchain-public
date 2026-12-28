/**
 * ScriptPanel — editable weather script with live read-time feedback.
 *
 * The announcer can freely edit the composed script (or hand-write one when
 * NWS is unreachable — see the error banner branch). Read-time is recomputed
 * locally on every keystroke rather than round-tripping to main: the 165wpm
 * heuristic is cheap pure math, and IPC latency would make the badge feel
 * laggy while typing.
 */
import React from "react";
import { Card, Button, Pill, useConfirm } from "../";
import { useTheme } from "../../theme";
import type { ComposedScript, WeatherAlert } from "../../../shared/weatherTypes";

interface ScriptPanelProps {
  script: ComposedScript | null;
  text: string;
  onTextChange: (t: string) => void;
  fetchedAt: string | null;
  fetchError: string | null;
  /** Active NWS alerts shown above the script (they also open the script text). */
  alerts?: WeatherAlert[];
  /** Set when the alerts fetch failed — the forecast still composed. */
  alertsError?: string | null;
  onRefresh: () => Promise<void>;
}

/**
 * Local mirror of scriptComposer's estimateReadSeconds (main/services/weather/
 * scriptComposer.ts): ~165 wpm, numeric tokens count double since they're
 * spoken as multi-word numbers ("97" → "ninety-seven"). Duplicated here (not
 * imported) so per-keystroke typing feedback never needs an IPC round-trip —
 * the main-process copy remains the source of truth for the composed script.
 */
const estimateReadSeconds = (text: string): number => {
  const tokens = text.split(/\s+/).filter(Boolean);
  let words = 0;
  for (const tok of tokens) words += /\d/.test(tok) ? 2 : 1;
  return (words / 165) * 60;
};

/** Formats an ISO timestamp as a local HH:MM clock string for the header. */
const formatClockTime = (iso: string): string => {
  const d = new Date(iso);
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
};

export const ScriptPanel: React.FC<ScriptPanelProps> = ({
  script,
  text,
  onTextChange,
  fetchedAt,
  fetchError,
  alerts,
  alertsError,
  onRefresh,
}) => {
  const { colors, tokens } = useTheme();
  const { confirm } = useConfirm();
  const [refreshing, setRefreshing] = React.useState(false);

  const words = text.split(/\s+/).filter(Boolean).length;
  const seconds = estimateReadSeconds(text);
  const over30 = seconds > 30;

  const handleRefresh = async () => {
    // Regenerating overwrites `text` with the freshly composed script — warn
    // first if the announcer has diverged from the last-fetched script so
    // hand edits aren't silently discarded.
    if (script && text !== script.text) {
      const ok = await confirm({
        type: "warning",
        title: "Discard edits?",
        message: "Regenerating will discard your edits — continue?",
        confirmLabel: "Regenerate",
      });
      if (!ok) return;
    }
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const textareaStyle: React.CSSProperties = {
    width: "100%",
    minHeight: "220px",
    padding: "12px 14px",
    fontSize: tokens.fontSize.sm,
    fontFamily: "Consolas, 'Courier New', monospace",
    lineHeight: 1.5,
    backgroundColor: colors.background.secondary,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    borderRadius: tokens.borderRadius.md,
    color: colors.ink.darkest,
    outline: "none",
    resize: "vertical",
    boxSizing: "border-box",
  };

  const headerRowStyle: React.CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: tokens.spacing.sm,
    flexWrap: "wrap",
    gap: tokens.spacing.sm,
  };

  const captionStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.xs,
    color: colors.ink.light,
    marginBottom: tokens.spacing.sm,
  };

  const footerRowStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacing.md,
    marginTop: tokens.spacing.sm,
  };

  const errorRowStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: tokens.spacing.sm,
    padding: "10px 12px",
    marginBottom: tokens.spacing.sm,
    borderRadius: tokens.borderRadius.md,
    border: `1px solid ${colors.semantic.error}`,
    backgroundColor: `${colors.semantic.error}15`,
    color: colors.semantic.error,
    fontSize: tokens.fontSize.sm,
  };

  return (
    <Card title="Script">
      <div style={headerRowStyle}>
        <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>
          {fetchedAt ? `Forecast as of ${formatClockTime(fetchedAt)}` : "Forecast not yet fetched"}
        </span>
        <Button variant="secondary" size="sm" loading={refreshing} onClick={handleRefresh}>
          Refresh
        </Button>
      </div>

      {script && (
        <div style={captionStyle}>Built from: {script.periodNames.join(", ")}</div>
      )}

      {alerts && alerts.length > 0 && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "2px",
            padding: "8px 10px",
            marginBottom: "8px",
            borderRadius: tokens.borderRadius.md,
            background: colors.semantic.warning + "22",
            border: `1px solid ${colors.semantic.warning}`,
            fontSize: tokens.fontSize.sm,
          }}
        >
          <strong style={{ fontSize: tokens.fontSize.xs, textTransform: "uppercase", letterSpacing: "0.05em" }}>
            Active alert{alerts.length === 1 ? "" : "s"} — read first
          </strong>
          {alerts.map((a, i) => (
            <span key={i}>
              {a.event}
              {a.severity && a.severity !== "Unknown" ? ` (${a.severity})` : ""}
            </span>
          ))}
        </div>
      )}

      {alertsError && (
        <div style={{ ...captionStyle, color: colors.semantic.warning }}>
          Could not check for weather alerts — the forecast above is unaffected.
        </div>
      )}

      {fetchError && (
        <div style={errorRowStyle}>
          <span>{fetchError}</span>
          <Button variant="danger" size="sm" onClick={handleRefresh} loading={refreshing}>
            Retry
          </Button>
        </div>
      )}

      <textarea
        style={textareaStyle}
        value={text}
        onChange={(e) => onTextChange(e.target.value)}
        placeholder="Script text will appear here once the forecast loads. You can also hand-write a script if NWS is unreachable."
      />

      <div style={footerRowStyle}>
        <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>
          {words} word{words === 1 ? "" : "s"}
        </span>
        <Pill color={over30 ? colors.semantic.warning : colors.semantic.success}>
          {over30 ? "Over 30s — trim" : `${seconds.toFixed(1)}s`}
        </Pill>
      </div>
    </Card>
  );
};
