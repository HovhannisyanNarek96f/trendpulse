import { defineConfig, devices } from "@playwright/test";

import { E2E_DATABASE_URL } from "./e2e/env";

const PORT = 3200;

/**
 * E2E against a production build (the standalone server, as in the Docker image), seeded into its own database
 * (trendpulse_e2e), so tests never touch dev data and run the same code users get.
 */
export default defineConfig({
    testDir: "e2e",
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 1 : 0,
    reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
    globalSetup: "./e2e/global-setup.ts",
    use: {
        baseURL: `http://127.0.0.1:${PORT}`,
        trace: "retain-on-failure",
    },
    projects: [
        { name: "desktop", use: { ...devices["Desktop Chrome"] } },
        { name: "mobile", use: { ...devices["Pixel 7"] } },
    ],
    webServer: {
        command: "sh e2e/serve.sh",
        // Not /api/health: Playwright starts the server *before* globalSetup creates the E2E database.
        url: `http://127.0.0.1:${PORT}/`,
        timeout: 240_000,
        reuseExistingServer: !process.env.CI,
        env: { DATABASE_URL: E2E_DATABASE_URL, NEXT_DIST_DIR: ".next-e2e", PORT: String(PORT), HOSTNAME: "127.0.0.1" },
    },
});
