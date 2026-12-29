/**
 * ExperimentalNotice — the strip at the top of a screen that hasn't had enough
 * real use to be trusted yet. `children` says what the person should check.
 *
 * The matching mark in the sidebar is `experimental: true` in MainLayout's
 * navItems. When a feature has proved itself, remove both.
 */
import React from "react";
import { useTheme } from "../../theme";
import { Pill } from "./Pill";

export const ExperimentalNotice: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { colors, tokens } = useTheme();

  return (
    <div
      role="note"
      aria-label="Experimental feature"
      style={{
        display: "flex",
        alignItems: "baseline",
        gap: tokens.spacing.sm,
        padding: `10px ${tokens.spacing.md}`,
        backgroundColor: colors.background.secondary,
        border: `${tokens.brushStroke.thin} solid ${colors.semantic.warning}`,
        borderRadius: "2px",
        fontSize: "13px",
        lineHeight: 1.5,
        color: colors.ink.darkest,
      }}
    >
      <Pill color={colors.semantic.warning}>Experimental</Pill>
      <span>{children}</span>
    </div>
  );
};
