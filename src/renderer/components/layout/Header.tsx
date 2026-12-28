/**
 * Header Component - Top bar with title and actions.
 */
import React from "react";
import { useTheme } from "../../theme";

interface HeaderProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

export const Header: React.FC<HeaderProps> = ({ title, subtitle, actions }) => {
  const { colors, tokens } = useTheme();

  const headerStyle: React.CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: `${tokens.spacing.md} ${tokens.spacing.lg}`,
    borderBottom: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    // No fill of its own: the title sits on the page, ruled off underneath.
    backgroundColor: "transparent",
  };

  const titleContainerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacing.xs,
  };

  const titleStyle: React.CSSProperties = {
    // Page titles use the label face, like the legend on a faceplate.
    fontFamily: tokens.fontFamily.label,
    fontSize: tokens.fontSize.xl,
    fontWeight: tokens.fontWeight.bold,
    letterSpacing: "0.1em",
    textTransform: "uppercase",
    color: colors.ink.darkest,
    margin: 0,
  };

  const subtitleStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.sm,
    color: colors.ink.medium,
    margin: 0,
  };

  const actionsStyle: React.CSSProperties = {
    display: "flex",
    gap: tokens.spacing.sm,
    alignItems: "center",
  };

  return (
    <header style={headerStyle}>
      <div style={titleContainerStyle}>
        <h2 style={titleStyle}>{title}</h2>
        {subtitle && <p style={subtitleStyle}>{subtitle}</p>}
      </div>
      {actions && <div style={actionsStyle}>{actions}</div>}
    </header>
  );
};
