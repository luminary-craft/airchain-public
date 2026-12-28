/**
 * Vite config for the UI preview only. Separate from electron.vite.config.ts
 * on purpose: this serves the renderer in a plain browser with a stubbed
 * bridge, and is never part of the app build.
 */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const repoRoot = path.resolve(__dirname, "..");

export default defineConfig({
  root: __dirname,
  plugins: [react()],
  server: {
    // Fixed port: another Vite app on this machine competes for the default.
    port: 5199,
    strictPort: true,
    // The preview imports the real renderer from ../src.
    fs: { allow: [repoRoot] },
  },
});
