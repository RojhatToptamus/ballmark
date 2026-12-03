import type { MarketState, PublicConfig } from "@ballmark/sdk/api-types";
import { expect, test } from "@playwright/test";

test("the market page shows the deployment's player and state from the guardian", async ({ page, request }) => {
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  const state = (await (await request.get("/api/state")).json()) as MarketState;
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(config.market.player.name);
  // Before the opening the headline is the auction's indicative price; afterwards the mark as a transfer value.
  await expect(page.getByText(state.phase === "PRE_OPENING" ? "Indicative opening price" : "Implied transfer value", { exact: true })).toBeVisible();
  if (config.market.player.fictional) await expect(page.getByText(/Fictional player for the test network$/)).toBeVisible();
  await expect(page.getByRole("contentinfo").getByText("Live")).toBeVisible();
});

test("a test wallet connects and the faucet funds it, read back from chain", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
  await page.getByRole("button", { name: /Test wallet for this browser/ }).click();
  await expect(page.getByRole("button", { name: /^Wallet [1-9A-HJ-NP-Za-km-z]{32,44}$/ })).toBeVisible();

  const walletUsdc = page.locator("dt", { hasText: /^Test USDC$/ }).locator("xpath=following-sibling::dd[1]");
  await expect(walletUsdc).toHaveText(/^0\.00 USDC$/);
  await page.getByRole("button", { name: "Get test funds" }).click();
  await expect(page.getByText(/^Received [\d,]+\.\d\d test USDC/)).toBeVisible();
  await expect(walletUsdc).not.toHaveText(/^0\.00 USDC$/);

  await page.getByRole("button", { name: "Get test funds" }).click();
  await expect(page.getByRole("alert")).toHaveText(/^The test faucet is at its limit\. Try again in \d+ (s|min|h)/);
});

test("the theme menu switches between light and dark", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Theme:/ }).click();
  await page.getByRole("menuitemradio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: /^Theme:/ }).click();
  await page.getByRole("menuitemradio", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("deleting the test wallet key connects a new test wallet", async ({ page }) => {
  await page.goto("/");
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
