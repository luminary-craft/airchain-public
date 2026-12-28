/**
 * Turns whatever theme name was saved into one that exists today.
 *
 * WHY this exists: the app used to have four themes (bridge, washi, yoru,
 * cyber) and now has one design in two modes. The saved preference is read
 * from a settings file and used to be trusted as-is, so a name that no longer
 * exists would make the theme lookup return nothing and crash the whole
 * interface on start-up. Every read of the saved value goes through here.
 */
import type { ThemeName } from "./types";

export const DEFAULT_THEME: ThemeName = "console-dark";

/** Removed themes, mapped to the mode closest to how each one looked. */
const LEGACY_THEMES: Record<string, ThemeName> = {
  bridge: "console-light", // the old default: white canvas
  washi: "console-light", // paper
  yoru: "console-dark", // night
  cyber: "console-dark",
};

/**
 * @param saved - The stored value, of any type (it comes from a JSON file).
 * @returns A theme that exists. Unknown, empty or missing values give the
 *   default rather than an error: a bad preference must never stop the app.
 */
export function resolveThemeName(saved: unknown): ThemeName {
  if (saved === "console-dark" || saved === "console-light") return saved;
  if (typeof saved === "string" && Object.prototype.hasOwnProperty.call(LEGACY_THEMES, saved)) {
    return LEGACY_THEMES[saved];
  }
  return DEFAULT_THEME;
}
