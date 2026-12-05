import { defineConfig } from "@playwright/test";

if (!process.env.SMOKE_URL) throw new Error("set SMOKE_URL to the site to test, for example http://localhost:4173");

// Browser smoke tests of a deployed site (web/smoke), run by the deploy workflow after a release is switched on and
// before it is confirmed. They only read: no wallet is funded and no transaction is sent. SMOKE_URL is the site to
// test (required); EXPECT_SHA, when set, is the commit the site must serve. Google Chrome must be
// installed (the GitHub-hosted Ubuntu runners have it).
export default defineConfig({
  testDir: "smoke",
  workers: 1,
  retries: 1,
  timeout: 60_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  outputDir: "test-results/smoke",
  use: { baseURL: process.env.SMOKE_URL, channel: "chrome", viewport: { width: 1440, height: 900 }, trace: "retain-on-failure" },
});
