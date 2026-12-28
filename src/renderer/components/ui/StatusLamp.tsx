/**
 * StatusLamp — a lamp and a word: the one way the app shows a state.
 *
 * It replaces the assorted pills, dots and badges that each screen had grown
 * for itself. Which colour and word a state gets is decided in
 * theme/statusColors.ts, never here and never by the caller, so every screen
 * says the same thing about the same state.
 *
 * The word is always shown. A lamp on its own fails anyone who cannot tell
 * red from green, and everyone on a washed-out studio monitor.
 */
import React from "react";
import { useTheme } from "../../theme";
import { lampColor, type Lamp, type LampColor } from "../../theme/statusColors";

interface StatusLampProps {
  /** From lampForDelivery() or lampForActivity(). */
  lamp: Lamp;
  /**
   * Replaces the word when the caller has something more specific to say
   * ("Held 12:00 AM"). It must still be words: an empty string is ignored
   * and the lamp's own word is shown.
   */
  label?: string;
  /** `sm` for dense rows (default), `md` where it stands alone. */
  size?: "sm" | "md";
  /** Dots-only use (the week strip). The word moves to a tooltip and to screen readers. */
  dotOnly?: boolean;
}

const KEYFRAMES_ID = "status-lamp-keyframes";

/** Installs the pulse animation once. Inline styles cannot declare keyframes. */
const ensureKeyframes = (): void => {
  if (typeof document === "undefined" || document.getElementById(KEYFRAMES_ID)) return;
  const style = document.createElement("style");
  style.id = KEYFRAMES_ID;
  style.textContent = `
    @keyframes statusLampPulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
    @media (prefers-reduced-motion: reduce) { .status-lamp-pulse { animation: none !important; } }
  `;
  document.head.appendChild(style);
};

/** A lamp is "lit" when it has something to say; unlit lamps do not glow. */
const isLit = (lamp: LampColor): boolean => lamp !== "off";

export const StatusLamp: React.FC<StatusLampProps> = ({ lamp, label, size = "sm", dotOnly = false }) => {
  const { colors, tokens } = useTheme();
  ensureKeyframes();

  const color = lampColor(lamp.lamp, colors);
  const lit = isLit(lamp.lamp);
  const word = label && label.trim() ? label : lamp.word;
  const diameter = size === "md" ? 12 : 9;

  const dotStyle: React.CSSProperties = {
    display: "inline-block",
    width: diameter,
    height: diameter,
    borderRadius: tokens.borderRadius.full,
    flexShrink: 0,
    // Unlit = a hollow ring, so "off" reads as an absent light, not a grey one.
    backgroundColor: lit ? color : "transparent",
    border: lit ? "none" : `1.5px solid ${color}`,
    // The only glow in the app. Hardware lamps bleed a little light.
    boxShadow: lit ? `0 0 ${size === "md" ? 8 : 6}px ${color}` : "none",
    // White = the engine is busy right now; it pulses so "working" is
    // distinguishable from "steady state" at a glance.
    animation: lamp.lamp === "white" ? "statusLampPulse 1.4s ease-in-out infinite" : undefined,
  };

  if (dotOnly) {
    return (
      <span
        role="img"
        aria-label={word}
        title={word}
        className={lamp.lamp === "white" ? "status-lamp-pulse" : undefined}
        style={dotStyle}
      />
    );
  }

  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: size === "md" ? "8px" : "6px",
        whiteSpace: "nowrap",
      }}
    >
      <span aria-hidden="true" className={lamp.lamp === "white" ? "status-lamp-pulse" : undefined} style={dotStyle} />
      <span
        style={{
          fontFamily: tokens.fontFamily.mono,
          fontSize: size === "md" ? tokens.fontSize.sm : tokens.fontSize.xs,
          fontWeight: tokens.fontWeight.medium,
          letterSpacing: "0.04em",
          textTransform: "uppercase",
          // Lit states take their colour; unlit ones stay in quiet ink.
          color: lit ? color : colors.ink.medium,
        }}
      >
        {word}
      </span>
    </span>
  );
};
