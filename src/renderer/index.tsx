import React from "react";
import ReactDOM from "react-dom/client";
// Bundled typefaces. Imported here, not in App, so they load before first paint.
import "./theme/fonts.css";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

root.render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
