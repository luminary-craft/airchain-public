/**
 * Console, light — the same design as consoleDark in brushed-aluminium greys.
 *
 * Same rules: colour means state only. The state colours are darker than in
 * dark mode so they stay legible as text and lamps on a light panel. The
 * sidebar (`rail`) stays dark here too: it is the fixed frame of the unit.
 */
import type { Theme } from "../types";

export const consoleLightTheme: Theme = {
  name: "console-light",
  displayName: "Light",
  colors: {
    background: {
      primary: "#d9d8d4", // page
      secondary: "#ecebe7", // panels
      tertiary: "#cfcec9", // inset wells
      elevated: "#f4f3f0", // dialogs, menus
      rail: "#1d1f22", // sidebar (dark in both modes)
    },

    ink: {
      darkest: "#17181a",
      dark: "#34373c",
      medium: "#55585d",
      light: "#7d8085",
      faint: "#b4b3ae",
    },

    accent: {
      primary: "#17181a",
      secondary: "#17804a",
      tertiary: "#c8321f",
    },

    semantic: {
      success: "#17804a",
      info: "#1f6fc4",
      warning: "#9a6400",
      error: "#c8321f",
    },

    shadow: {
      subtle: "transparent",
      medium: "transparent",
      strong: "rgba(0, 0, 0, 0.25)",
    },

    interactive: {
      hover: "rgba(23, 24, 26, 0.06)",
      active: "rgba(23, 24, 26, 0.12)",
      focus: "rgba(23, 24, 26, 0.40)",
    },
  },
};
