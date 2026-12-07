import type { MarketState, PortfolioSummary, PublicConfig, TradingAccounts } from "@ballmark/sdk/api-types";
import { expect, type Page, test } from "@playwright/test";
import { usdc } from "../src/lib/format";
import { confirmed, limitOrder, onboard, walletButton } from "./wallet";

// The portfolio across markets: one row per market where the wallet has a trading account, the sum of their equity,
// and the deposit and cancel of a market done from its row. Values are checked against the guardian's reading of the
// chain. Real transactions with a fresh test wallet.

const section = (page: Page, name: string) => page.getByRole("region", { name });

test("signed out, the portfolio asks to sign in and offers no market to choose", async ({ page }) => {
  await page.goto("/portfolio");
  await expect(page.getByText("You are not signed in")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Market/ })).toHaveCount(0);
});

test("a trading account shows in its market's row, in the sum, and takes a deposit and a cancel from there", async ({ page, request }) => {
  test.setTimeout(180_000);
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  const state = (await (await request.get("/api/state")).json()) as MarketState;
  const mark = BigInt(state.markPrice), low = BigInt(state.band.low);
  await onboard(page, "500");
  await limitOrder(page, "Long", low + (mark - low) / 2n, "5", true);
  const owner = (await walletButton(page).getAttribute("aria-label"))!.replace(/^Wallet /, "");

  await page.goto("/portfolio");
  const name = config.market.player.name;
  const row = section(page, "Trading accounts").getByRole("row").filter({ hasText: name });
  // A new wallet has a trading account in this market only: a market without one has no row.
  await expect(section(page, "Trading accounts").locator("tbody tr")).toHaveCount(1, { timeout: 30_000 });

  const accounts = (await (await request.get(`/api/accounts/${owner}`)).json()) as TradingAccounts;
  const read = async () => (await (await request.get(`/api/portfolio/${accounts.portfolio}`)).json()) as PortfolioSummary;
  const pf = await read();
  await expect(row.getByRole("cell").nth(1)).toHaveText(usdc(BigInt(pf.equity)));
  await expect(row.getByRole("cell").nth(2)).toHaveText(usdc(BigInt(pf.withdrawable), "floor"));
  await expect(section(page, "Account overview").getByText("Sum of 1 trading account")).toBeVisible();
  await expect(section(page, "Account overview").locator("dd").first()).toHaveText(`${usdc(BigInt(pf.equity))} USDC`);

  await row.getByRole("button", { name: "Deposit" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(name);
  await dialog.getByLabel("Amount", { exact: true }).fill("1");
  await dialog.getByRole("button", { name: "Deposit test USDC" }).click();
  await confirmed(page, "Deposit 1.00 USDC");
  await expect.poll(async () => BigInt((await read()).capital), { timeout: 30_000 }).toBe(BigInt(pf.capital) + 1_000_000n);

  const orders = section(page, "Open orders");
  await expect(orders.getByRole("row").filter({ hasText: name })).toHaveCount(1);
  await orders.getByRole("button", { name: "Cancel", exact: true }).click();
  await confirmed(page, /^Cancel buy order at/);
  await expect(orders.getByText("No open orders")).toBeVisible({ timeout: 30_000 });
});
