/**
 * Theme Store - Manages theme preference with file-based persistence via IPC.
 *
 * Note: localStorage doesn't persist across Electron restarts in dev mode,
 * so we use IPC to save settings to a JSON file in the app data directory.
 */
import { create } from "zustand";
import type { ThemeName } from "../theme/types";
import { resolveThemeName, DEFAULT_THEME } from "../theme/resolveThemeName";

interface ThemeState {
  themeName: ThemeName;
  isHydrated: boolean;
  setThemeName: (name: ThemeName) => void;
  hydrate: () => Promise<void>;
}

export const useThemeStore = create<ThemeState>()((set, get) => ({
  themeName: DEFAULT_THEME,
  isHydrated: false,

  setThemeName: async (name: ThemeName) => {
    console.log("[ThemeStore] Setting theme to:", name);
    set({ themeName: name });

    // Save to main process storage via IPC
    try {
      const result = await window.bridgeApi.setSetting("themeName", name);
      if (result.success) {
        console.log("[ThemeStore] Theme saved to file storage");
      } else {
        console.error("[ThemeStore] Failed to save theme:", result.error);
      }
    } catch (e) {
      console.error("[ThemeStore] IPC error saving theme:", e);
    }
  },

  hydrate: async () => {
    // Don't re-hydrate if already done
    if (get().isHydrated) return;

    console.log("[ThemeStore] Hydrating from file storage...");
    try {
      const result = await window.bridgeApi.getSetting("themeName");
      if (result.success && result.data) {
        // WHY resolve instead of trusting the stored string: installs made
        // before the Console redesign have one of four retired theme names
        // saved. Used as-is, that name finds no theme and the app crashes.
        const themeName = resolveThemeName(result.data);
        console.log("[ThemeStore] Loaded theme from storage:", result.data, "->", themeName);
        set({ themeName, isHydrated: true });
        if (themeName !== result.data) {
          // Save the translated name so this happens once, not on every start.
          // Best-effort: if it fails we simply translate again next time.
          window.bridgeApi
            .setSetting("themeName", themeName)
            .catch((e: unknown) => console.error("[ThemeStore] Could not save translated theme:", e));
        }
      } else {
        console.log("[ThemeStore] No saved theme, using default:", DEFAULT_THEME);
        set({ isHydrated: true });
      }
    } catch (e) {
      console.error("[ThemeStore] IPC error loading theme:", e);
      set({ isHydrated: true });
    }
  },
}));
