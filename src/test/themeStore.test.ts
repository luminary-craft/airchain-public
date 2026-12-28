/**
 * ThemeStore Tests
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { useThemeStore } from "../renderer/store/themeStore";

describe("ThemeStore", () => {
    beforeEach(() => {
        // Reset store state
        useThemeStore.setState({ themeName: "console-light", isHydrated: false });
        vi.clearAllMocks();
    });

    describe("initial state", () => {
        it("should have default theme as console-light", () => {
            const { themeName } = useThemeStore.getState();
            expect(themeName).toBe("console-light");
        });

        it("should not be hydrated initially", () => {
            const { isHydrated } = useThemeStore.getState();
            expect(isHydrated).toBe(false);
        });
    });

    describe("setThemeName", () => {
        it("should update theme name", async () => {
            // Mock bridgeApi.setSetting to resolve successfully
            (window.bridgeApi.setSetting as any).mockResolvedValue({ success: true });

            const { setThemeName } = useThemeStore.getState();
            await setThemeName("console-dark");

            const { themeName } = useThemeStore.getState();
            expect(themeName).toBe("console-dark");
        });

        it("should call bridgeApi.setSetting", async () => {
            (window.bridgeApi.setSetting as any).mockResolvedValue({ success: true });

            const { setThemeName } = useThemeStore.getState();
            await setThemeName("console-dark");

            expect(window.bridgeApi.setSetting).toHaveBeenCalledWith("themeName", "console-dark");
        });

        it("should handle setSetting errors gracefully", async () => {
            (window.bridgeApi.setSetting as any).mockResolvedValue({
                success: false,
                error: "Failed to save",
            });

            const { setThemeName } = useThemeStore.getState();
            await setThemeName("console-dark");

            // Theme should still be set locally even if save fails
            const { themeName } = useThemeStore.getState();
            expect(themeName).toBe("console-dark");
        });
    });

    describe("hydrate", () => {
        it("should load theme from storage", async () => {
            (window.bridgeApi.getSetting as any).mockResolvedValue({
                success: true,
                data: "console-dark",
            });

            const { hydrate } = useThemeStore.getState();
            await hydrate();

            const { themeName, isHydrated } = useThemeStore.getState();
            expect(themeName).toBe("console-dark");
            expect(isHydrated).toBe(true);
        });

        it("should use default theme if no saved theme", async () => {
            (window.bridgeApi.getSetting as any).mockResolvedValue({
                success: true,
                data: null,
            });

            const { hydrate } = useThemeStore.getState();
            await hydrate();

            const { themeName, isHydrated } = useThemeStore.getState();
            // Nothing saved: the store keeps whatever it already had.
            expect(themeName).toBe("console-light");
            expect(isHydrated).toBe(true);
        });

        it("translates a retired theme name and saves the translation", async () => {
            // WHY: installs made before the Console redesign have one of four
            // old names saved. Used as-is it matched no theme and crashed the
            // interface on start-up.
            (window.bridgeApi.getSetting as any).mockResolvedValue({ success: true, data: "yoru" });
            (window.bridgeApi.setSetting as any).mockResolvedValue({ success: true });

            await useThemeStore.getState().hydrate();

            expect(useThemeStore.getState().themeName).toBe("console-dark");
            // Written back so the translation happens once, not on every start.
            expect(window.bridgeApi.setSetting).toHaveBeenCalledWith("themeName", "console-dark");
        });

        it("falls back to the default for a saved value it does not recognise", async () => {
            (window.bridgeApi.getSetting as any).mockResolvedValue({ success: true, data: "no-such-theme" });
            (window.bridgeApi.setSetting as any).mockResolvedValue({ success: true });

            await useThemeStore.getState().hydrate();

            expect(useThemeStore.getState().themeName).toBe("console-dark");
        });

        it("does not rewrite a saved name that is already current", async () => {
            (window.bridgeApi.getSetting as any).mockResolvedValue({ success: true, data: "console-light" });

            await useThemeStore.getState().hydrate();

            expect(window.bridgeApi.setSetting).not.toHaveBeenCalled();
        });

        it("should not re-hydrate if already hydrated", async () => {
            // Set hydrated
            useThemeStore.setState({ isHydrated: true });

            const { hydrate } = useThemeStore.getState();
            await hydrate();

            // getSetting should not be called
            expect(window.bridgeApi.getSetting).not.toHaveBeenCalled();
        });

        it("should handle hydration errors", async () => {
            (window.bridgeApi.getSetting as any).mockRejectedValue(new Error("IPC error"));

            const { hydrate } = useThemeStore.getState();
            await hydrate();

            const { isHydrated } = useThemeStore.getState();
            expect(isHydrated).toBe(true); // Should still mark as hydrated to prevent retries
        });
    });
});
