/**
 * ThemeContext - Provides theme colors and tokens to all components.
 */
import React, { createContext, useContext, useMemo, useEffect } from "react";
import type { Theme, ThemeName, ThemeColors } from "./types";
import type { DesignTokens } from "./tokens";
import { tokens } from "./tokens";
import { consoleDarkTheme, consoleLightTheme } from "./themes";
import { DEFAULT_THEME } from "./resolveThemeName";

interface ThemeContextValue {
  theme: Theme;
  themeName: ThemeName;
  colors: ThemeColors;
  tokens: DesignTokens;
}

const themes: Record<ThemeName, Theme> = {
  "console-dark": consoleDarkTheme,
  "console-light": consoleLightTheme,
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

interface ThemeProviderProps {
  themeName: ThemeName;
  children: React.ReactNode;
}

/**
 * Generates CSS custom properties from theme colors.
 */
const generateCSSVariables = (colors: ThemeColors): string => {
  return `
    :root {
      /* Background */
      --bg-primary: ${colors.background.primary};
      --bg-secondary: ${colors.background.secondary};
      --bg-tertiary: ${colors.background.tertiary};
      --bg-elevated: ${colors.background.elevated};
      --bg-rail: ${colors.background.rail};

      /* Ink/Text */
      --ink-darkest: ${colors.ink.darkest};
      --ink-dark: ${colors.ink.dark};
      --ink-medium: ${colors.ink.medium};
      --ink-light: ${colors.ink.light};
      --ink-faint: ${colors.ink.faint};

      /* Accent */
      --accent-primary: ${colors.accent.primary};
      --accent-secondary: ${colors.accent.secondary};
      --accent-tertiary: ${colors.accent.tertiary};

      /* Semantic */
      --color-success: ${colors.semantic.success};
      --color-warning: ${colors.semantic.warning};
      --color-error: ${colors.semantic.error};
      --color-info: ${colors.semantic.info};

      /* Shadow */
      --shadow-subtle: ${colors.shadow.subtle};
      --shadow-medium: ${colors.shadow.medium};
      --shadow-strong: ${colors.shadow.strong};

      /* Interactive */
      --hover: ${colors.interactive.hover};
      --active: ${colors.interactive.active};
      --focus: ${colors.interactive.focus};
    }
  `;
};

export const ThemeProvider: React.FC<ThemeProviderProps> = ({ themeName, children }) => {
  // WHY the fallback: a name that is not in the map (a stale saved value
  // that slipped past the store) used to give `undefined` here and crash the
  // whole interface on `theme.colors`. Showing the default is always better.
  const theme = themes[themeName] ?? themes[DEFAULT_THEME];

  // Inject CSS variables when theme changes
  useEffect(() => {
    const styleId = "theme-variables";
    let styleTag = document.getElementById(styleId) as HTMLStyleElement | null;

    if (!styleTag) {
      styleTag = document.createElement("style");
      styleTag.id = styleId;
      document.head.appendChild(styleTag);
    }

    styleTag.textContent = generateCSSVariables(theme.colors);

    return () => {
      // Don't remove on cleanup - let the next theme update it
    };
  }, [theme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      themeName,
      colors: theme.colors,
      tokens,
    }),
    [theme, themeName]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

/**
 * Hook to access theme colors and tokens.
 */
export const useTheme = (): ThemeContextValue => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
};

/**
 * Get all available themes for theme switcher.
 */
export const getAvailableThemes = (): Array<{ name: ThemeName; displayName: string }> => {
  return Object.values(themes).map((t) => ({
    name: t.name as ThemeName,
    displayName: t.displayName,
  }));
};
