/**
 * Console, dark — the default look: studio hardware.
 *
 * Graphite panels, off-white ink, and colour used ONLY for state (see
 * ):
 *   green = released, blue = held and standing by, amber = needs attention,
 *   red = missed or failed.
 * Selection, focus and primary buttons are ink, never a hue, so a lit colour
 * on screen always means something.
 */
import type { Theme } from "../types";

export const consoleDarkTheme: Theme = {
  name: "console-dark",
  displayName: "Dark",
  colors: {
    background: {
      primary: "#17181a", // page
      secondary: "#212327", // panels
      tertiary: "#141517", // inset wells (darker than the panel they sit in)
      elevated: "#2a2c31", // dialogs, menus
      rail: "#0e0f10", // sidebar
    },

    ink: {
      darkest: "#e7e8ea", // primary text
      dark: "#c3c5c9", // secondary text
      medium: "#8d9197", // labels, metadata
      light: "#6c7076", // placeholder, disabled, unlit
      faint: "#34373c", // hairlines
    },

    // Not decorative. `primary` is ink so primary actions carry no hue;
    // the other two alias state colours for components that ask for them.
    accent: {
      primary: "#e7e8ea",
      secondary: "#35d07f",
      tertiary: "#ff5b4d",
    },

    semantic: {
      success: "#35d07f", // released
      info: "#4da3ff", // held, standing by
      warning: "#ffb224", // needs attention / not in yet
      error: "#ff5b4d", // missed or failed
    },

    // Flat by rule: depth comes from hairlines and the darker wells, not
    // shadows. Transparent rather than removed so components keep compiling.
    shadow: {
      subtle: "transparent",
      medium: "transparent",
      strong: "rgba(0, 0, 0, 0.5)", // dialogs only: they must separate from the page
    },

    interactive: {
      hover: "rgba(231, 232, 234, 0.06)",
      active: "rgba(231, 232, 234, 0.12)",
      focus: "rgba(231, 232, 234, 0.40)",
    },
  },
};
