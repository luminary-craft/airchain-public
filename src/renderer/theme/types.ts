/**
 * Theme Type Definitions
 */

export interface ThemeColors {
  // Background layers (paper/surface)
  background: {
    primary: string; // Main background
    secondary: string; // Cards, elevated surfaces
    tertiary: string; // Subtle differentiation
    elevated: string; // Highest elevation (modals, dropdowns)
    /**
     * The sidebar. Its own key because it stays dark in BOTH modes, as the
     * fixed frame of the unit; it used to borrow `primary`.
     */
    rail: string;
  };

  // Text/ink colors
  ink: {
    darkest: string; // Primary text
    dark: string; // Secondary text
    medium: string; // Tertiary text
    light: string; // Disabled/placeholder
    faint: string; // Borders, dividers
  };

  // Accent colors (natural pigments)
  accent: {
    primary: string; // Primary action color
    secondary: string; // Secondary accent
    tertiary: string; // Tertiary accent
  };

  // Semantic colors
  semantic: {
    success: string;
    warning: string;
    error: string;
    info: string;
  };

  // Shadow/depth
  shadow: {
    subtle: string;
    medium: string;
    strong: string;
  };

  // Interactive states
  interactive: {
    hover: string;
    active: string;
    focus: string;
  };
}

export interface Theme {
  name: string;
  displayName: string;
  colors: ThemeColors;
}

/**
 * One design in two modes. Saved names of the four retired themes are
 * translated by resolveThemeName(); never cast a stored string to this type.
 */
export type ThemeName = "console-dark" | "console-light";
