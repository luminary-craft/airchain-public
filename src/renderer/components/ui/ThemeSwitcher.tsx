/**
 * ThemeSwitcher — a two-position DARK / LIGHT switch in the sidebar footer.
 *
 * There is one design in two modes, so this is a switch, not a menu of
 * themes. It lives on the rail, which is dark in both modes, so its colours
 * are fixed light-on-dark rather than taken from the theme's ink.
 */
import React from "react";
import { useTheme } from "../../theme";
import type { ThemeName } from "../../theme";
import { useThemeStore } from "../../store/themeStore";

const MODES: Array<{ name: ThemeName; label: string }> = [
  { name: "console-dark", label: "Dark" },
  { name: "console-light", label: "Light" },
];

export const ThemeSwitcher: React.FC = () => {
  const { tokens, themeName } = useTheme();
  const setThemeName = useThemeStore((state) => state.setThemeName);

  const segmentStyle = (isActive: boolean): React.CSSProperties => ({
    flex: 1,
    padding: "5px 0",
    fontFamily: tokens.fontFamily.label,
    fontSize: "12px",
    fontWeight: tokens.fontWeight.semibold,
    letterSpacing: tokens.letterSpacing.label,
    textTransform: "uppercase",
    // The selected position is filled white: a physical switch, not a hue.
    color: isActive ? "#0e0f10" : "#b9bcc0",
    backgroundColor: isActive ? "#e7e8ea" : "transparent",
    border: "none",
    borderRadius: 0,
    cursor: isActive ? "default" : "pointer",
    transition: `background-color ${tokens.transition.fast}, color ${tokens.transition.fast}`,
  });

  return (
    <div
      role="group"
      aria-label="Appearance"
      style={{ display: "flex", border: "1px solid rgba(255, 255, 255, 0.25)", borderRadius: tokens.borderRadius.sm, overflow: "hidden" }}
    >
      {MODES.map((mode) => {
        const isActive = mode.name === themeName;
        return (
          <button
            key={mode.name}
            type="button"
            aria-pressed={isActive}
            style={segmentStyle(isActive)}
            onClick={() => {
              if (!isActive) setThemeName(mode.name);
            }}
          >
            {mode.label}
          </button>
        );
      })}
    </div>
  );
};
