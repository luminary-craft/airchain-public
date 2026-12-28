/**
 * Design Tokens - Consistent spacing, typography, and effects.
 * These tokens are theme-agnostic and shared across all themes.
 */

export const spacing = {
  xs: "4px",
  sm: "8px",
  md: "16px",
  lg: "24px",
  xl: "32px",
  xxl: "48px",
} as const;

// Square corners everywhere: the look is machined hardware, not soft cards.
// WHY all four steps are the same value rather than deleting three of them:
// every component already asks for sm/md/lg/xl, so changing the values here
// restyles the whole app without touching a component. `full` stays round for
// status lamps and switches.
export const borderRadius = {
  none: "0",
  sm: "2px",
  md: "2px",
  lg: "2px",
  xl: "2px",
  full: "9999px",
} as const;

export const fontSize = {
  xs: "11px",
  sm: "13px",
  md: "14px",
  lg: "16px",
  xl: "20px",
  xxl: "28px", // readout numbers
} as const;

export const fontWeight = {
  normal: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
} as const;

// Three faces, one job each. All three ship inside the app (theme/fonts.css),
// so the fallbacks only show for the instant before a face has loaded.
//   label: the "engraved panel" voice. Capitals with wide tracking, for
//          labels, navigation and buttons. Never for running text.
//   body:  names and anything read as a sentence.
//   mono:  times, counts, filenames: anything that is a readout.
export const fontFamily = {
  label: "'Barlow Condensed', 'Arial Narrow', 'Segoe UI', sans-serif",
  body: "'IBM Plex Sans', 'Segoe UI', system-ui, sans-serif",
  mono: "'IBM Plex Mono', Consolas, 'Courier New', monospace",
} as const;

// Tracking for the label face. Condensed capitals set tight look cramped;
// this is what makes them read as engraving.
export const letterSpacing = {
  label: "0.16em",
  wide: "0.2em",
} as const;

export const lineHeight = {
  tight: 1.25,
  normal: 1.5,
  relaxed: 1.75,
} as const;

export const transition = {
  fast: "150ms ease",
  normal: "250ms ease",
  slow: "400ms ease",
} as const;

// Japanese-inspired brush stroke weights
export const brushStroke = {
  thin: "1px",
  medium: "2px",
  thick: "3px",
} as const;

// Z-index layers
export const zIndex = {
  base: 0,
  dropdown: 100,
  sticky: 200,
  modal: 300,
  popover: 400,
  tooltip: 500,
} as const;

export const tokens = {
  spacing,
  borderRadius,
  fontSize,
  fontWeight,
  fontFamily,
  letterSpacing,
  lineHeight,
  transition,
  brushStroke,
  zIndex,
} as const;

export type DesignTokens = typeof tokens;
