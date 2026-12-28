/**
 * Decides what the main window should load: a dev server, or the bundled files.
 *
 * Kept as a pure function (rather than inline in createWindow) so the decision
 * can be tested without standing up Electron — see src/test/rendererTarget.test.ts
 * for the incident this guards against.
 */

/** Where the main window should point. */
export type RendererTarget = { kind: "url"; url: string } | { kind: "file" };

/**
 * Resolve the renderer target from the environment.
 *
 * @param env - Process environment. Only ELECTRON_RENDERER_URL is consulted; it
 *   is set by `electron-vite dev` to the address the renderer dev server
 *   ACTUALLY bound, which is not always 5173 — Vite silently increments the port
 *   when another project already holds it.
 * @param isPackaged - app.isPackaged. Packaged builds always load their own
 *   bundled renderer, so a stray env var cannot point a station's install at
 *   someone's laptop.
 * @returns The dev server URL to load, or a marker to load the bundled index.html.
 */
export function resolveRendererTarget(
  // Record<> rather than { ELECTRON_RENDERER_URL?: string }: process.env is
  // typed as an index signature, and an all-optional target trips TypeScript's
  // weak-type check (TS2559) against it.
  env: Record<string, string | undefined>,
  isPackaged: boolean
): RendererTarget {
  if (isPackaged) return { kind: "file" };

  const url = env.ELECTRON_RENDERER_URL?.trim();

  // WHY no port fallback: guessing a port is what caused the original bug. A
  // guessed loadURL against a DIFFERENT Vite app succeeds, so nothing throws and
  // no catch fires — the window just quietly renders the other app. Loading the
  // built renderer instead fails visibly (stale or missing) rather than silently
  // wrong.
  if (!url) return { kind: "file" };

  return { kind: "url", url };
}
