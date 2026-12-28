import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  main: {
    build: {
      lib: {
        entry: path.join(__dirname, "src/main/index.ts"),
        formats: ["cjs"], // Main process must be CommonJS for Electron
      },
      rollupOptions: {
        output: {
          entryFileNames: "[name].cjs",
        },
        // Don't bundle electron or native modules.
        // WHY onnxruntime-node: ships prebuilt .node binaries that cannot be
        // bundled by rollup (CJS require of native addons). Must be externalized
        // so it's resolved from node_modules at runtime.
        external: ["electron", "better-sqlite3", "onnxruntime-node"],
      },
    },
    vite: {
      resolve: {
        alias: {
          "@shared": path.join(__dirname, "src/shared"),
        },
      },
    },
  },
  preload: {
    build: {
      lib: {
        entry: path.join(__dirname, "src/main/preload.ts"),
        formats: ["cjs"], // Preload must be CommonJS for Electron sandbox
      },
      rollupOptions: {
        output: {
          entryFileNames: "[name].cjs",
        },
      },
    },
  },
  renderer: {
    root: "src/renderer",
    build: {
      rollupOptions: {
        input: path.join(__dirname, "src/renderer/index.html"),
      },
    },
    vite: {
      plugins: [react()],
    },
  },
});
