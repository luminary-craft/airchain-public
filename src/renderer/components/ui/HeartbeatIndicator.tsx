/**
 * HeartbeatIndicator — small circular progress that shows seconds remaining
 * until the release-scheduler's next minute-boundary tick.
 *
 * The engine's release scheduler fires on each wall-clock minute (at :00) to
 * re-evaluate held-promo release times, run polls, and rotate the queue. This
 * indicator is a purely visual, client-side approximation of when that fire
 * happens — it ticks every second based on the renderer's clock, so operators
 * can see "the engine is about to do something" without needing to tail logs.
 *
 * It is NOT synced over IPC with the main process — drift of up to ~1s is
 * acceptable for an indicator whose only job is "is a tick coming soon?"
 */
import React, { useEffect, useState } from "react";
import { useTheme } from "../../theme";

const TICK_PERIOD_SEC = 60;

export const HeartbeatIndicator: React.FC = () => {
  const { colors, tokens } = useTheme();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    // Tick on the wall-clock second boundary for accuracy. Using 1 s setInterval
    // with no alignment would drift visibly; computing the delay to the next
    // whole second keeps the ring smooth.
    let timerId: number | undefined;
    const schedule = () => {
      const ms = 1000 - (Date.now() % 1000);
      timerId = window.setTimeout(() => {
        setNow(new Date());
        schedule();
      }, ms);
    };
    schedule();
    return () => {
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, []);

  const seconds = now.getSeconds();
  const secondsUntilTick = TICK_PERIOD_SEC - seconds;
  const progress = seconds / TICK_PERIOD_SEC; // 0 → 1 across the minute

  // Circle geometry
  const size = 20;
  const strokeWidth = 2;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - progress);

  const isAboutToFire = secondsUntilTick <= 3;

  const wrapperStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacing.xs,
    padding: `${tokens.spacing.xs} ${tokens.spacing.sm}`,
    borderRadius: tokens.borderRadius.md,
    // It sits on the sidebar rail, which is dark in BOTH modes, so its
    // colours are fixed light-on-dark rather than taken from the theme ink.
    backgroundColor: "transparent",
    color: "#b9bcc0",
    fontFamily: tokens.fontFamily.mono,
    fontSize: tokens.fontSize.xs,
    userSelect: "none",
  };

  return (
    <div
      style={wrapperStyle}
      title={`Engine heartbeat — next tick in ${secondsUntilTick}s`}
      aria-label={`Engine heartbeat, next tick in ${secondsUntilTick} seconds`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255, 255, 255, 0.15)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={isAboutToFire ? colors.semantic.success : "#e7e8ea"}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: "stroke-dashoffset 250ms linear, stroke 250ms ease" }}
        />
      </svg>
      <span style={{ fontVariantNumeric: "tabular-nums" }}>
        {secondsUntilTick}s
      </span>
    </div>
  );
};
