import { defineConfig } from "@playwright/test";

// Browser tests against the running local stack: the shared validator, a guardian (GUARDIAN_URL in
// web/.env.local) and this app's dev server, which Playwright starts when it is not already running. Every test
// makes real transactions. The tests use the installed Google Chrome, so no browser download is needed.
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  outputDir: "test-results",
  use: { baseURL: "http://localhost:5173", channel: "chrome", viewport: { width: 1440, height: 900 }, trace: "retain-on-failure" },
  webServer: { command: "pnpm dev", url: "http://localhost:5173", reuseExistingServer: true, timeout: 60_000 },
});
