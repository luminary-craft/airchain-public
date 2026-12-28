/**
 * Entry point for the UI preview (see README.md in this folder).
 *
 * Order matters: the bridge stub is installed BEFORE the app module is
 * imported, because App checks for `window.bridgeApi` on its first render and
 * shows a "bridge unavailable" screen if it is missing.
 */
import React from "react";
import ReactDOM from "react-dom/client";
import "../src/renderer/theme/fonts.css";
import { installBridgeStub } from "./bridgeStub";

// `?theme=console-light` lets both modes be opened (and screenshotted)
// without clicking through Settings.
const params = new URLSearchParams(window.location.search);
installBridgeStub(params.get("theme"));

async function start(): Promise<void> {
  const [{ App }, { ErrorBoundary }] = await Promise.all([
    import("../src/renderer/App"),
    import("../src/renderer/components/ErrorBoundary"),
  ]);
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>
  );
}

start().catch((err) => {
  // A failed import would otherwise leave a blank page with no explanation.
  console.error("[preview] Failed to start:", err);
  document.body.textContent = `Preview failed to start: ${err instanceof Error ? err.message : String(err)}`;
});
