/**
 * Tests for dev-renderer target resolution.
 *
 * WHY this exists: the main process used to read VITE_DEV_SERVER_URL — a variable
 * electron-vite never sets (that name belongs to vite-plugin-electron / Tauri).
 * With it always undefined, the window fell through to a hardcoded
 * http://localhost:5173.
 *
 * That is only correct while 5173 happens to be ours. Running a second Vite app
 * (CheckSpree) first takes 5173, Airchain's own dev server silently moves to
 * 5174, and the hardcoded loadURL then SUCCEEDS against the other app's server.
 * The result observed on real hardware: Airchain's main process booted normally
 * and logged its usual startup, but the window showed the other app's title and
 * a blank body. Nothing errored, because loading the wrong server is not a
 * failure — it is a successful load of the wrong thing.
 *
 * The fix is to trust the port electron-vite actually bound (ELECTRON_RENDERER_URL)
 * and never to guess a port. These tests pin both halves of that.
 */
import { describe, it, expect } from "vitest";
import { resolveRendererTarget } from "../main/utils/rendererTarget";

describe("resolveRendererTarget", () => {
  it("uses the URL electron-vite bound, whatever port it landed on", () => {
    // The regression: 5174 must be honoured, not overridden by a guess at 5173.
    expect(
      resolveRendererTarget({ ELECTRON_RENDERER_URL: "http://localhost:5174" }, false)
    ).toEqual({ kind: "url", url: "http://localhost:5174" });
  });

  it("uses the bound URL on the default port too", () => {
    expect(
      resolveRendererTarget({ ELECTRON_RENDERER_URL: "http://localhost:5173" }, false)
    ).toEqual({ kind: "url", url: "http://localhost:5173" });
  });

  it("never guesses a port when the dev server URL is absent", () => {
    // Guessing is what let another app's dev server hijack the window.
    expect(resolveRendererTarget({}, false)).toEqual({ kind: "file" });
  });

  it("treats an empty dev server URL as absent", () => {
    expect(resolveRendererTarget({ ELECTRON_RENDERER_URL: "" }, false)).toEqual({ kind: "file" });
  });

  it("ignores a whitespace-only dev server URL", () => {
    expect(resolveRendererTarget({ ELECTRON_RENDERER_URL: "   " }, false)).toEqual({
      kind: "file",
    });
  });

  it("ignores the dev server URL entirely when packaged", () => {
    // A stray env var in an installed build must never point the app at a
    // developer's laptop; packaged always loads its own bundled renderer.
    expect(resolveRendererTarget({ ELECTRON_RENDERER_URL: "http://localhost:5173" }, true)).toEqual(
      { kind: "file" }
    );
  });

  it("loads the bundled renderer when packaged with no env at all", () => {
    expect(resolveRendererTarget({}, true)).toEqual({ kind: "file" });
  });
});
