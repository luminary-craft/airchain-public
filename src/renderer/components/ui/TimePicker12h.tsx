/**
 * TimePicker12h — user-friendly time picker that stores HH:MM:SS (24-hour)
 * strings but presents hour/minute/AM-PM selects.
 *
 * Storage contract: the `value` prop and the string passed to `onChange` are
 * always either an empty string or a zero-padded "HH:MM:SS" (24-hour). This
 * keeps backend metadata (CART/BWF chunks, DB rows) unchanged — only the UI
 * representation changes.
 *
 * Seconds default to "00" on change; a seconds field would be more precision
 * than broadcast scheduling needs and clutters the UI.
 */
import React from "react";
import { useTheme } from "../../theme";

interface TimePicker12hProps {
  label?: string;
  /** HH:MM:SS (24-hour) or empty string */
  value: string;
  onChange: (hhmmss: string) => void;
}

interface Parsed {
  hour12: number; // 1..12
  minute: number; // 0..59
  period: "AM" | "PM";
}

const pad2 = (n: number) => String(n).padStart(2, "0");

// Parse "HH:MM:SS" / "HH:MM" into 12-hour pieces. Empty/invalid → 12:00 AM
// so the selects always render a valid state. The actual stored value is
// only updated when the user changes something, so a blank field stays blank
// until they touch a select.
const parse = (v: string): Parsed => {
  if (!v) return { hour12: 12, minute: 0, period: "AM" };
  const parts = v.split(":");
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) {
    return { hour12: 12, minute: 0, period: "AM" };
  }
  const period: "AM" | "PM" = h >= 12 ? "PM" : "AM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return { hour12, minute: m, period };
};

const format = ({ hour12, minute, period }: Parsed): string => {
  const h24 = period === "AM" ? (hour12 === 12 ? 0 : hour12) : hour12 === 12 ? 12 : hour12 + 12;
  return `${pad2(h24)}:${pad2(minute)}:00`;
};

export const TimePicker12h: React.FC<TimePicker12hProps> = ({ label, value, onChange }) => {
  const { colors, tokens } = useTheme();
  const parsed = parse(value);

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  };

  const labelStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.sm,
    fontWeight: tokens.fontWeight.medium,
    color: colors.ink.medium,
  };

  const selectStyle: React.CSSProperties = {
    padding: "10px 10px",
    fontSize: tokens.fontSize.sm,
    backgroundColor: colors.background.secondary,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    borderRadius: tokens.borderRadius.md,
    color: colors.ink.darkest,
    outline: "none",
    cursor: "pointer",
    fontFamily: "inherit",
  };

  const update = (next: Partial<Parsed>) => {
    const merged: Parsed = { ...parsed, ...next };
    onChange(format(merged));
  };

  const hourOptions = Array.from({ length: 12 }, (_, i) => i + 1);
  // 1-minute granularity. Coarser steps (5-min) caused quick-fill values like
  // 11:59 PM to silently desync because 59 wasn't in the option list, leaving
  // the select stuck on the nearest match while the underlying value diverged.
  const minuteOptions = Array.from({ length: 60 }, (_, i) => i);

  return (
    <div style={containerStyle}>
      {label && <label style={labelStyle}>{label}</label>}
      <div style={{ display: "flex", gap: tokens.spacing.xs }}>
        <select
          aria-label={label ? `${label} hour` : "Hour"}
          style={{ ...selectStyle, flex: 1 }}
          value={parsed.hour12}
          onChange={(e) => update({ hour12: Number(e.target.value) })}
        >
          {hourOptions.map((h) => (
            <option key={h} value={h}>{h}</option>
          ))}
        </select>
        <select
          aria-label={label ? `${label} minute` : "Minute"}
          style={{ ...selectStyle, flex: 1 }}
          value={parsed.minute}
          onChange={(e) => update({ minute: Number(e.target.value) })}
        >
          {minuteOptions.map((m) => (
            <option key={m} value={m}>{pad2(m)}</option>
          ))}
        </select>
        <select
          aria-label={label ? `${label} period` : "AM or PM"}
          style={{ ...selectStyle, flex: 1 }}
          value={parsed.period}
          onChange={(e) => update({ period: e.target.value as "AM" | "PM" })}
        >
          <option value="AM">AM</option>
          <option value="PM">PM</option>
        </select>
      </div>
    </div>
  );
};
