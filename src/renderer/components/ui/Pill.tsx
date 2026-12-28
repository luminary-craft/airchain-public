/**
 * Pill — a small outlined tag for things that are NOT a state: "Promo",
 * "3 in a row", a count. For a state (released, held, error...) use
 * StatusLamp instead, so colour keeps meaning state and nothing else.
 *
 * Console design: square, flat, mono. No tinted fill.
 *
 * `color` may be any CSS colour. (It used to have to be 6-digit hex, because
 * the fill was built by appending an alpha suffix; there is no fill now.)
 */
import React from "react";

export const Pill: React.FC<{ color: string; children: React.ReactNode }> = ({
  color,
  children,
}) => (
  <span
    style={{
      display: "inline-block",
      padding: "1px 7px",
      borderRadius: "2px",
      fontFamily: "'IBM Plex Mono', Consolas, monospace",
      fontSize: "11px",
      fontWeight: 500,
      letterSpacing: "0.04em",
      textTransform: "uppercase",
      backgroundColor: "transparent",
      border: `1px solid ${color}`,
      color,
      whiteSpace: "nowrap",
    }}
  >
    {children}
  </span>
);
