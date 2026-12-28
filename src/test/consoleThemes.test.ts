/**
 * Tests for the Console themes and the saved-theme translation.
 *
 * WHY contrast is tested rather than eyeballed: the two themes are one design
 * in two modes, and light mode is the one nobody looks at day to day. A value
 * tuned in dark can quietly become unreadable in light. These checks hold the
 * line at the WCAG AA ratio for text.
 */
import { describe, it, expect } from "vitest";
import { consoleDarkTheme, consoleLightTheme, resolveThemeName } from "../renderer/theme";

/** Relative luminance of a #rrggbb colour (WCAG 2.x definition). */
const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe.each([
  ["dark", consoleDarkTheme],
  ["light", consoleLightTheme],
])("Console theme, %s", (_mode, theme) => {
  const { background, ink, semantic } = theme.colors;
  const surfaces = [background.primary, background.secondary, background.tertiary];

  it("keeps body and label text readable on every surface (AA, 4.5:1)", () => {
    for (const surface of surfaces) {
      for (const text of [ink.darkest, ink.dark, ink.medium]) {
        expect(contrast(text, surface), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps the four state colours legible on panels (3:1, they are lamps and short words)", () => {
    for (const state of Object.values(semantic)) {
      expect(contrast(state, background.secondary), `${state} on panel`).toBeGreaterThanOrEqual(3);
    }
  });

  it("keeps light sidebar text readable on the dark rail", () => {
    // Sidebar text is always light, because the rail is dark in both modes.
    expect(contrast("#b9bcc0", background.rail)).toBeGreaterThanOrEqual(4.5);
  });

  it("uses ink, not a hue, for the primary accent", () => {
    // Rule 1 of the design: colour means state and nothing else.
    expect(theme.colors.accent.primary).toBe(ink.darkest);
  });
});

describe("resolveThemeName", () => {
  it("keeps the current theme names", () => {
    expect(resolveThemeName("console-dark")).toBe("console-dark");
    expect(resolveThemeName("console-light")).toBe("console-light");
  });

  it("moves each retired theme to the nearest mode", () => {
    expect(resolveThemeName("bridge")).toBe("console-light");
    expect(resolveThemeName("washi")).toBe("console-light");
    expect(resolveThemeName("yoru")).toBe("console-dark");
    expect(resolveThemeName("cyber")).toBe("console-dark");
  });

  it("falls back to dark for anything missing or unrecognised", () => {
    // The value comes from a settings file; a bad one used to crash start-up.
    for (const bad of [undefined, null, "", 42, {}, "nonsense", "constructor", "__proto__"]) {
      expect(resolveThemeName(bad)).toBe("console-dark");
    }
  });
});
