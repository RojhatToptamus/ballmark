import { liquidationMarks } from "@ballmark/sdk";
import type { Activity, MarketState, MarketSummary, Page as ApiPage, PortfolioSummary, PublicConfig, TradingAccounts } from "@ballmark/sdk/api-types";
import { expect, type Page, test } from "@playwright/test";
import { price, units, usdc, usdMillions } from "../src/lib/format";
import { replay } from "../src/lib/pnl";
import { getTestFunds } from "./faucet";
import { acknowledgeRisks, confirmed, limitOrder, onboard, submitTake, ticketOf, walletButton } from "./wallet";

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

// Each portfolio row reads its own market. A short in a market other than the guardian's default one shows the entry,
// value and risk levels of that market, and its Close previews that position. Needs a second open market with bids
// (`pnpm markets:create`); otherwise it skips. The app shows risk levels only for a position settled after the latest
// oracle update, so the checks follow the trade, which settles it.
test("a position in a second market shows that market's entry, value and risk levels", async ({ page, request }) => {
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  const markets = (await (await request.get("/api/markets")).json()) as MarketSummary[];
  const other = markets.find((m) => m.slug !== config.market.slug && m.phase === "OPEN");
  test.skip(!other, "needs a second market in the open phase");
  test.setTimeout(180_000);
  const at = (path: string) => `/api/m/${other!.slug}${path}`;
  const otherConfig = (await (await request.get(at("/config"))).json()) as PublicConfig;

  await page.goto(`/markets/${other!.slug}`);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Continue with a test account" }).click();
  await expect(walletButton(page)).toBeVisible();
  await getTestFunds(page);
  const ticket = ticketOf(page);
  await ticket.getByRole("button", { name: "Create trading account" }).click();
  await confirmed(page, "Create trading account");
  await ticket.getByRole("button", { name: "Deposit test USDC" }).click();
  await page.getByRole("dialog").getByLabel("Amount", { exact: true }).fill("500");
  await page.getByRole("dialog").getByRole("button", { name: "Deposit test USDC" }).click();
  await confirmed(page, "Deposit 500.00 USDC");
  await ticket.getByRole("radio", { name: "Short" }).click();
  await ticket.getByRole("radio", { name: "Units" }).click();
  await ticket.getByLabel("Amount", { exact: true }).fill("5");
  const sell = ticket.getByRole("button", { name: "Short 5 units" });
  await expect(sell).toBeEnabled({ timeout: 30_000 });
  await submitTake(page, ticket, sell, "Short 5 units", () => acknowledgeRisks(page));
  await confirmed(page, "Short 5 units");

  // The expected values, from this market's own answers: its portfolio, its mark and its maintenance margin.
  const owner = (await walletButton(page).getAttribute("aria-label"))!.replace(/^Wallet /, "");
  const accounts = (await (await request.get(at(`/accounts/${owner}`))).json()) as TradingAccounts;
  const pf = (await (await request.get(at(`/portfolio/${accounts.portfolio}`))).json()) as PortfolioSummary;
  const state = (await (await request.get(at("/state"))).json()) as MarketState;
  // The indexer reads the trade a moment after it confirms.
  const readHistory = async () => ((await (await request.get(at(`/accounts/${owner}/activity?limit=500`))).json()) as ApiPage<Activity>).items;
  await expect.poll(async () => (await readHistory()).some((a) => a.type === "trade"), { timeout: 30_000 }).toBe(true);
  const history = await readHistory();
  expect(pf.side).toBe("short");
  expect(pf.lastRefreshSlot, "the trade settled the position after the latest oracle update").toBeGreaterThanOrEqual(state.lastOracleSlot);
  const qty = BigInt(pf.qty), mark = BigInt(state.markPrice);
  const marks = liquidationMarks("short", qty, BigInt(pf.equity) + BigInt(pf.pendingProfit), mark, BigInt(otherConfig.market.params.mmBps));
  const entry = replay([...history].reverse()).entry!;

  await page.goto("/portfolio");
  const row = page.getByRole("region", { name: "Positions" }).getByRole("row").filter({ hasText: other!.player.name });
  await expect(row.locator("td[data-label='Position']")).toHaveText(`Short ${units(qty, "floor")} units`, { timeout: 30_000 });
  await expect(row.locator("td[data-label='Entry ($m)']")).toHaveText(price(entry, 4));
  await expect(row.locator("td[data-label='Value (USDC)']")).toHaveText(usdc((qty * mark) / 1_000_000n));
  await expect(row.locator("td[data-label='Risk levels']")).toContainText(`Liquidation above ${usdMillions(marks.liquidation!)}`);
  await expect(row.locator("td[data-label='Risk levels']")).toContainText(`Collateral used up above ${usdMillions(marks.bankrupt!)}`);

  await row.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog", { name: "Close position" })).toContainText(`Short ${units(qty, "floor")} units`);
});
