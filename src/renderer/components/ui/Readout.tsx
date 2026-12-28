/**
 * Readout — an engraved label over one large number, like a counter on a
 * piece of studio gear. Used in a row of two to four at the top of a page so
 * the state of the station can be read from across the room.
 *
 * `ReadoutRow` draws the shared frame and the hairlines between cells.
 */
import React from "react";
import { useTheme } from "../../theme";
import { lampColor, type LampColor } from "../../theme/statusColors";

interface ReadoutProps {
  label: string;
  /** A count. Anything that is not a finite number shows as "--", never NaN. */
  value: number | null | undefined;
  /**
   * Lamp colour for the number. It only takes the colour when the value is
   * above zero: "0 missing" in red would shout about nothing.
   */
  tone?: LampColor;
}

export const Readout: React.FC<ReadoutProps> = ({ label, value, tone = "off" }) => {
  const { colors, tokens } = useTheme();
  const known = typeof value === "number" && Number.isFinite(value);
  const active = known && (value as number) > 0 && tone !== "off";

  return (
    <div style={{ backgroundColor: colors.background.secondary, padding: "10px 14px", minWidth: 0 }}>
      <div
        style={{
          fontFamily: tokens.fontFamily.label,
          fontSize: tokens.fontSize.xs,
          fontWeight: tokens.fontWeight.semibold,
          letterSpacing: tokens.letterSpacing.wide,
          textTransform: "uppercase",
          color: colors.ink.medium,
        }}
      >
        {label}
      </div>
      <div
        style={{
          fontFamily: tokens.fontFamily.mono,
          fontSize: tokens.fontSize.xxl,
          fontWeight: tokens.fontWeight.semibold,
          lineHeight: 1.1,
          marginTop: "2px",
          color: active ? lampColor(tone, colors) : known ? colors.ink.darkest : colors.ink.light,
        }}
      >
        {/* Two digits, like a counter: 03, not 3. */}
        {known ? String(value).padStart(2, "0") : "--"}
      </div>
    </div>
  );
};

export const ReadoutRow: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { colors } = useTheme();
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(${React.Children.count(children) || 1}, minmax(0, 1fr))`,
        // 1px gaps over a hairline-coloured background draw the dividers.
        gap: "1px",
        backgroundColor: colors.ink.faint,
        border: `1px solid ${colors.ink.faint}`,
      }}
    >
      {children}
    </div>
  );
};
