import type { MarketState, PortfolioSummary, TradingAccounts } from "@ballmark/sdk/api-types";
import { expect, test } from "@playwright/test";
import { shortAddress, usdc } from "../src/lib/format";
import { accountValue, confirmed, limitOrder, onboard, ordersTable, walletButton } from "./wallet";

// The connected wallet's balances against the guardian's own reading of the chain, and the same wallet after a
// reload and in a second browser. Real transactions with fresh test wallets.

const ownerOf = async (page: import("@playwright/test").Page) => (await walletButton(page).getAttribute("aria-label"))!.replace(/^Wallet /, "");

test("a new wallet's balances match the guardian's reading of its portfolio", async ({ page, request }) => {
  test.setTimeout(120_000);
  await onboard(page, "1000");
  const owner = await ownerOf(page);
  const accounts = (await (await request.get(`/api/accounts/${owner}`)).json()) as TradingAccounts;
  expect(accounts.portfolio, "the guardian finds the trading account").not.toBeNull();
  const pf = (await (await request.get(`/api/portfolio/${accounts.portfolio}`)).json()) as PortfolioSummary;

  await expect(accountValue(page, "Equity")).toHaveText(`${usdc(BigInt(pf.equity))} USDC`);
  await expect(accountValue(page, "Initial margin")).toHaveText(`${usdc(BigInt(pf.initialMargin))} USDC`);
  await expect(accountValue(page, "Withdrawable")).toHaveText(`${usdc(BigInt(pf.withdrawable), "floor")} USDC`);
  await expect(accountValue(page, "Trading account")).toHaveText(shortAddress(accounts.portfolio!));
});

test("after a reload and in a second browser, the same wallet shows the same state", async ({ browser, request }) => {
  test.setTimeout(180_000);
  const state = (await (await request.get("/api/state")).json()) as MarketState;
  const mark = BigInt(state.markPrice), low = BigInt(state.band.low);
  const first = await browser.newContext();
  const page = await first.newPage();
  await onboard(page, "500");
  await limitOrder(page, "Long", low + (mark - low) / 2n, "5", true);

  const rows = ["Equity", "Initial margin", "Withdrawable", "Wallet test USDC", "Wallet SOL", "Trading account"];
  const read = async (p: typeof page) => {
    await p.getByRole("tab", { name: /^Orders/ }).click();
    await expect(ordersTable(p).locator("tbody tr")).toHaveCount(1, { timeout: 30_000 });
    return {
      owner: await ownerOf(p),
      values: await Promise.all(rows.map((r) => accountValue(p, r).textContent())),
      orders: await ordersTable(p).locator("tbody").innerText(),
    };
  };
  const before = await read(page);

  await page.reload();
  await expect(walletButton(page)).toBeVisible();
  await expect.poll(() => read(page), { timeout: 30_000 }).toEqual(before);

  // A second browser profile with this browser's storage holds the same test wallet key.
  const second = await browser.newContext({ storageState: await first.storageState() });
  const other = await second.newPage();
  await other.goto("/");
  await expect(walletButton(other)).toBeVisible();
  await expect.poll(() => read(other), { timeout: 30_000 }).toEqual(before);

  await ordersTable(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await confirmed(page, /^Cancel buy order at/);
  await expect(other.getByText("No open orders")).toBeVisible({ timeout: 30_000 });
  await first.close();
  await second.close();
});
