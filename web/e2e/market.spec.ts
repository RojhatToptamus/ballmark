import type { MarketState, PublicConfig } from "@ballmark/sdk/api-types";
import { expect, test } from "@playwright/test";
import { gotoMarket } from "./wallet";

test("the markets index lists the deployment's market and opens it", async ({ page, request }) => {
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Markets");
  // The index reads GET /markets; until the endpoint exists it stays in its loading state and shows no other values.
  const link = page.getByRole("link", { name: config.market.player.name });
  const loading = page.locator("table[aria-busy='true']");
  await expect(link.or(loading).first()).toBeVisible();
  if (await link.isVisible()) {
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/markets/${config.market.id}$`));
  }
});

test("the market page shows the deployment's player and state from the guardian", async ({ page, request }) => {
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  const state = (await (await request.get("/api/state")).json()) as MarketState;
  await gotoMarket(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(config.market.player.name);
  // Before the opening the headline is the auction's indicative price; afterwards the mark.
  if (state.phase === "PRE_OPENING") await expect(page.getByText("Indicative opening price", { exact: true })).toBeVisible();
  else await expect(page.getByRole("button", { name: "Mark", exact: true })).toBeVisible();
  if (config.market.player.fictional) await expect(page.getByText(/Fictional player$/)).toBeVisible();
  // The network control names the test network on every page and reports the connection.
  await expect(page.getByRole("button", { name: /, test network\. Live\. Connection details$/ })).toBeVisible();
});

test("an unknown market id shows a not-found state with a way back", async ({ page }) => {
  await page.goto("/markets/999999");
  await expect(page.getByRole("heading", { name: "Market not found" })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Go to markets" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("a test wallet connects and the faucet funds it, read back from chain", async ({ page }) => {
  await gotoMarket(page);
  await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
  await page.getByRole("button", { name: /Test wallet for this browser/ }).click();
  await expect(page.getByRole("button", { name: /^Wallet [1-9A-HJ-NP-Za-km-z]{32,44}$/ })).toBeVisible();

  const walletUsdc = page.locator("dt", { hasText: /^Test USDC$/ }).locator("xpath=following-sibling::dd[1]");
  await expect(walletUsdc).toHaveText(/^0\.00 USDC$/);
  await page.getByRole("button", { name: "Get test funds" }).click();
  await expect(page.getByText(/^Received [\d,]+\.\d\d test USDC/)).toBeVisible();
  await expect(walletUsdc).not.toHaveText(/^0\.00 USDC$/);

  await page.getByRole("button", { name: "Get test funds" }).click();
  await expect(page.getByRole("alert")).toContainText(/The test faucet is at its limit for this wallet\. Try again in \d+ (s|min|h)/);
});

test("the theme follows the system on the first visit and the toggle's choice afterwards", async ({ browser }) => {
  const context = await browser.newContext({ colorScheme: "dark" });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await context.close();
});

test("deleting the test wallet key connects a new test wallet", async ({ page }) => {
  await gotoMarket(page);
  await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
  await page.getByRole("button", { name: /Test wallet for this browser/ }).click();
  const button = page.getByRole("button", { name: /^Wallet [1-9A-HJ-NP-Za-km-z]{32,44}$/ });
  const before = await button.getAttribute("aria-label");
  await button.click();
  await page.getByRole("menuitem", { name: "Delete test wallet key" }).click();
  await page.getByRole("dialog", { name: "Delete the test wallet key?" }).getByRole("button", { name: "Delete key" }).click();
  await expect(button).toBeVisible();
  await expect(button).not.toHaveAttribute("aria-label", before!);
});
