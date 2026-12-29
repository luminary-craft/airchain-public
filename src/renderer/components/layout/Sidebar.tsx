/**
 * Sidebar Component - the fixed frame of the unit: brand, navigation, footer.
 *
 * Console design notes:
 * - The rail is dark in BOTH modes (`background.rail`), so its text colours
 *   are fixed here rather than taken from the theme's ink, which flips.
 * - Navigation is words only, in the label face. The emoji icons are gone:
 *   they were the single most "generated dashboard" thing on screen.
 * - The selected item is marked with a white bar and a lighter background,
 *   not a colour. Colour is reserved for state (see theme/statusColors.ts).
 */
import React from "react";
import { useTheme } from "../../theme";

interface NavItem {
  id: string;
  label: string;
  /** No longer rendered; kept optional so existing callers still compile. */
  icon?: string;
  path: string;
  /** Marks a screen that hasn't had enough real use yet. Pair with ExperimentalNotice on the page. */
  experimental?: boolean;
}

interface SidebarProps {
  items: NavItem[];
  activeItem: string;
  onNavigate: (path: string) => void;
  footer?: React.ReactNode;
}

/** Fixed rail ink: light on dark in both modes (contrast-tested in consoleThemes.test.ts). */
const RAIL_INK = "#b9bcc0";
const RAIL_INK_ACTIVE = "#ffffff";
const RAIL_HAIRLINE = "rgba(255, 255, 255, 0.10)";
const RAIL_ACTIVE_BG = "rgba(255, 255, 255, 0.07)";

export const Sidebar: React.FC<SidebarProps> = ({ items, activeItem, onNavigate, footer }) => {
  const { colors, tokens } = useTheme();

  const sidebarStyle: React.CSSProperties = {
    width: "184px",
    flexShrink: 0,
    backgroundColor: colors.background.rail,
    borderRight: `1px solid ${RAIL_HAIRLINE}`,
    display: "flex",
    flexDirection: "column",
    height: "100%",
  };

  const logoStyle: React.CSSProperties = {
    padding: `${tokens.spacing.md} ${tokens.spacing.md} 14px`,
  };

  const logoTextStyle: React.CSSProperties = {
    fontFamily: tokens.fontFamily.label,
    fontSize: "19px",
    fontWeight: tokens.fontWeight.bold,
    letterSpacing: "0.22em",
    textTransform: "uppercase",
    color: RAIL_INK_ACTIVE,
    margin: 0,
  };

  const navStyle: React.CSSProperties = {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    overflowY: "auto",
  };

  const getNavItemStyle = (isActive: boolean): React.CSSProperties => ({
    display: "block",
    padding: `9px ${tokens.spacing.md} 9px 13px`,
    fontFamily: tokens.fontFamily.label,
    fontSize: "13px",
    fontWeight: tokens.fontWeight.semibold,
    letterSpacing: tokens.letterSpacing.label,
    // CSS uppercase, so the text in the page (and in tests, and to screen
    // readers) is still "To Do", not "TO DO".
    textTransform: "uppercase",
    color: isActive ? RAIL_INK_ACTIVE : RAIL_INK,
    backgroundColor: isActive ? RAIL_ACTIVE_BG : "transparent",
    border: "none",
    borderLeft: `3px solid ${isActive ? RAIL_INK_ACTIVE : "transparent"}`,
    borderRadius: 0,
    cursor: "pointer",
    textAlign: "left",
    width: "100%",
    transition: `background-color ${tokens.transition.fast}, color ${tokens.transition.fast}`,
  });

  const experimentalStyle: React.CSSProperties = {
    display: "block",
    marginTop: "1px",
    fontSize: "11px",
    fontWeight: tokens.fontWeight.normal,
    letterSpacing: "0.02em",
    textTransform: "none",
  };

  const footerStyle: React.CSSProperties = {
    padding: tokens.spacing.sm,
    borderTop: `1px solid ${RAIL_HAIRLINE}`,
  };

  return (
    <aside style={sidebarStyle}>
      <div style={logoStyle}>
        <h1 style={logoTextStyle}>Airchain</h1>
      </div>
      <nav style={navStyle}>
        {items.map((item) => {
          const isActive = item.id === activeItem;
          return (
            <button
              key={item.id}
              style={getNavItemStyle(isActive)}
              aria-current={isActive ? "page" : undefined}
              onClick={() => onNavigate(item.path)}
            >
              {item.label}
              {item.experimental && <span style={experimentalStyle}> Experimental</span>}
            </button>
          );
        })}
      </nav>
      {footer && <div style={footerStyle}>{footer}</div>}
    </aside>
  );
};
