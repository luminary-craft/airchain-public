import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

// The weather wording tests expect US Central time, so they pass on a computer in any time zone.
process.env.TZ = "America/Chicago";

export default defineConfig({
    plugins: [react()],
    test: {
        globals: true,
        environment: "happy-dom",
        setupFiles: "./src/test/setup.ts",
        include: ["src/**/*.{test,spec}.{ts,tsx}"],
        coverage: {
            provider: "v8",
            reporter: ["text", "html", "lcov"],
            include: ["src/**/*.{ts,tsx}"],
            exclude: [
                "src/**/*.d.ts",
                "src/**/*.config.ts",
                "src/test/**",
                "src/**/*.spec.ts",
                "src/**/*.test.ts",
                "src/main/index.ts",
                "src/main/preload.ts",
            ],
            reportsDirectory: "./coverage",
            thresholds: {
                lines: 40,
                functions: 40,
                branches: 40,
                statements: 40,
            },
        },
    },
    resolve: {
        alias: {
            "@": path.resolve(__dirname, "./src"),
        },
    },
});
