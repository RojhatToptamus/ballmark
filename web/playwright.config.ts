import { defineConfig } from "@playwright/test";

// Browser tests against the running local stack: the shared validator, a guardian (GUARDIAN_URL in
// web/.env.local) and this app's dev server on WEB_PORT (default 5173), which Playwright starts when nothing runs
// there. Every test makes real transactions. The tests use the installed Google Chrome, so no browser download is
// needed.
const url = `http://localhost:${process.env.WEB_PORT || 5173}`;

export default defineConfig({
  testDir: "e2e",
  // Every test uses its own fresh wallets, so two run side by side. opening.spec.ts opens a market that is still in the
  // pre-opening phase (`pnpm demo:localnet --no-open`) before the others run; on an open market it skips.
  workers: 2,
  projects: [
    { name: "opening", testMatch: /opening\.spec\.ts/ },
    { name: "app", testIgnore: /opening\.spec\.ts/, dependencies: ["opening"] },
  ],
  // On a shared CI runner a transaction can take longer than a test's wait; the tests tolerate orders left by an
  // earlier attempt, so one retry there is safe. Locally a failure shows at once.
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  outputDir: "test-results",
  use: { baseURL: url, channel: "chrome", viewport: { width: 1440, height: 900 }, trace: "retain-on-failure" },
  webServer: { command: "pnpm dev", url, reuseExistingServer: true, timeout: 60_000 },
});
