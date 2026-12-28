/**
 * Card Component - the panel: a flat, hairline-bordered surface with an
 * optional engraved label strip. (Named Card for history; every page uses it.)
 *
 * Console design: no shadow, square corners, and the title is a small
 * capital label rather than a heading, so content, not chrome, leads the eye.
 *
 * Optional collapsible mode: when `collapsible` is true the header becomes a
 * clickable affordance that expands/collapses the content. State is local to
 * the Card and seeded by `defaultExpanded` (default: true).
 */
import React, { useState } from "react";
import { useTheme } from "../../theme";

interface CardProps {
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
  padding?: "none" | "sm" | "md" | "lg";
  style?: React.CSSProperties;
  /** When true, the header toggles content visibility on click. Requires `title`. */
  collapsible?: boolean;
  /** Initial expanded state when `collapsible` is true. Default: true. */
  defaultExpanded?: boolean;
}

export const Card: React.FC<CardProps> = ({
  title,
  subtitle,
  children,
  padding = "md",
  style,
  collapsible = false,
  defaultExpanded = true,
}) => {
  const { colors, tokens } = useTheme();
  const [expanded, setExpanded] = useState(defaultExpanded);

  // Collapsible cards must have a title to click on. Without one, fall back to
  // non-collapsible behavior so we don't render an unclickable mystery box.
  const isCollapsible = collapsible && !!title;
  const isOpen = !isCollapsible || expanded;

  const paddingValues = {
    none: "0",
    sm: tokens.spacing.sm,
    md: tokens.spacing.md,
    lg: tokens.spacing.lg,
  };

  const cardStyle: React.CSSProperties = {
    backgroundColor: colors.background.secondary,
    borderRadius: tokens.borderRadius.lg,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    overflow: "hidden",
    ...style,
  };

  const headerStyle: React.CSSProperties = {
    // The label strip is deliberately shallower than the content padding:
    // it is a legend, not a heading.
    padding: `7px ${padding === "none" ? tokens.spacing.md : paddingValues[padding]}`,
    // Only show the header divider when content is visible — collapsed cards
    // look cleaner without a trailing rule under the title.
    borderBottom: isOpen
      ? `${tokens.brushStroke.thin} solid ${colors.ink.faint}`
      : "none",
    cursor: isCollapsible ? "pointer" : "default",
    userSelect: isCollapsible ? "none" : "auto",
    display: isCollapsible ? "flex" : "block",
    alignItems: "flex-start",
    gap: tokens.spacing.sm,
    transition: `background-color ${tokens.transition.fast}`,
  };

  const titleStyle: React.CSSProperties = {
    fontFamily: tokens.fontFamily.label,
    fontSize: "12px",
    fontWeight: tokens.fontWeight.semibold,
    letterSpacing: tokens.letterSpacing.wide,
    textTransform: "uppercase",
    color: colors.ink.medium,
    margin: 0,
  };

  const subtitleStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.xs,
    color: colors.ink.light,
    marginTop: "1px",
  };

  const contentStyle: React.CSSProperties = {
    padding: paddingValues[padding],
  };

  // Chevron rotates 90° when expanded. Pure CSS transform — no icon library.
  const chevronStyle: React.CSSProperties = {
    display: "inline-block",
    fontSize: tokens.fontSize.sm,
    color: colors.ink.medium,
    marginTop: "2px",
    transform: expanded ? "rotate(90deg)" : "rotate(0deg)",
    transition: `transform ${tokens.transition.fast}`,
    width: "12px",
    flexShrink: 0,
  };

  const headerInteractive: React.HTMLAttributes<HTMLDivElement> = isCollapsible
    ? {
        role: "button",
        tabIndex: 0,
        "aria-expanded": expanded,
        onClick: () => setExpanded((v) => !v),
        onKeyDown: (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setExpanded((v) => !v);
          }
        },
      }
    : {};

  return (
    <div style={cardStyle}>
      {(title || subtitle) && (
        <div style={headerStyle} {...headerInteractive}>
          {isCollapsible && <span style={chevronStyle}>▶</span>}
          <div style={{ flex: 1 }}>
            {title && <h3 style={titleStyle}>{title}</h3>}
            {subtitle && <p style={subtitleStyle}>{subtitle}</p>}
          </div>
        </div>
      )}
      {isOpen && <div style={contentStyle}>{children}</div>}
    </div>
  );
};
