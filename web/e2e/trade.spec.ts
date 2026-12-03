import { fillPrice, orderFromWire } from "@ballmark/sdk";
import type { BookSnapshot, MarketState } from "@ballmark/sdk/api-types";
import { expect, type Locator, type Page, test } from "@playwright/test";

// Two test wallets in two browser contexts trade through the order book with real transactions on localnet. Wallet A
// rests orders, wallet B takes part of A's ask, closes and withdraws, and A cancels the rest. The market must be open.

const E6 = 1_000_000n;
const text = (v: bigint) => `${v / E6}.${(v % E6).toString().padStart(6, "0")}`;

const ticketOf = (page: Page) => page.getByRole("complementary", { name: "Trade" });

/** Waits for the transaction toast with this title to finish, and fails with its text if it did not confirm. */
async function confirmed(page: Page, title: string | RegExp) {
  const toast = page.getByRole("region", { name: "Transactions" }).locator(":scope > div").filter({ hasText: title }).last();
  await expect(toast).toContainText(/Confirmed|Failed/, { timeout: 60_000 });
  expect(await toast.textContent()).toContain("Confirmed");
}

async function acknowledgeRisks(page: Page) {
  await page.getByRole("button", { name: "I understand the risks" }).click();
}

/** Connect a fresh test wallet, fund it from the faucet, create its trading account and deposit. */
async function onboard(page: Page, deposit: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
  await page.getByRole("button", { name: /Test wallet for this browser/ }).click();
  await expect(page.getByRole("button", { name: /^Wallet [1-9A-HJ-NP-Za-km-z]{32,44}$/ })).toBeVisible();
  await page.getByRole("button", { name: "Get test funds" }).click();
  await expect(page.getByText(/^Received/)).toBeVisible({ timeout: 30_000 });

  const ticket = ticketOf(page);
  await ticket.getByRole("button", { name: "Create trading account" }).click();
  await confirmed(page, "Create trading account");
  await ticket.getByRole("button", { name: "Deposit test USDC" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount", { exact: true }).fill(deposit);
  await dialog.getByRole("button", { name: "Deposit test USDC" }).click();
  await confirmed(page, `Deposit ${Number(deposit).toLocaleString("en-US", { minimumFractionDigits: 2 })} USDC`);
}

async function limitOrder(page: Page, side: "Long" | "Short", price: bigint, units: string, firstTrade: boolean) {
  const ticket = ticketOf(page);
  await ticket.getByRole("radio", { name: "Limit" }).click();
  await ticket.getByRole("radio", { name: side }).click();
  await ticket.getByLabel("Limit price").fill(text(price));
  await ticket.getByRole("radio", { name: "Units" }).click();
  await ticket.getByLabel("Amount", { exact: true }).fill(units);
  await ticket.getByRole("button", { name: `Place ${side.toLowerCase()} order` }).click();
  if (firstTrade) await acknowledgeRisks(page);
  await confirmed(page, `Place ${side.toLowerCase()} order`);
}

const ordersTable = (page: Page): Locator => page.locator("table").filter({ hasText: "Type" });

test("two wallets: limit order, partial take, close, withdraw, cancel", async ({ browser, request }) => {
  test.setTimeout(240_000);
  const state = (await (await request.get("/api/state")).json()) as MarketState;
  expect(state.phase, "the market must be open for this test").toBe("OPEN");
  const book = (await (await request.get("/api/book")).json()) as BookSnapshot;
  const mark = BigInt(state.markPrice), band = { low: BigInt(state.band.low), high: BigInt(state.band.high) };
  // The price a market buy pays each resting ask now, by the SDK's rule. Orders of earlier runs may rest anywhere.
  const fills = book.orders.filter((o) => o.side === "ask").map((o) => fillPrice(orderFromWire(o), { markPrice: mark, band, slot: BigInt(book.slot) }));
  const bestAsk = fills.reduce<bigint>((best, p) => (p !== null && p < best ? p : best), band.high + 1n);
  // A's ask goes strictly below every other takeable ask, between the mark and the best ask when there is room, so
  // B's market buy fills it first. A's bid rests below its ask.
  const floor = bestAsk > mark + 1n ? mark : band.low;
  expect(bestAsk > floor + 1n, "the book leaves no takeable price below the best ask").toBe(true);
  const askPrice = floor + (bestAsk - floor) / 2n;
  const bidPrice = band.low + (askPrice - band.low) / 2n;

  const maker = await (await browser.newContext()).newPage();
  const taker = await (await browser.newContext()).newPage();

  await onboard(maker, "1000");
  await limitOrder(maker, "Short", askPrice, "40", true);
  await limitOrder(maker, "Long", bidPrice, "40", false);

  await onboard(taker, "1000");
  const ticket = ticketOf(taker);
  await ticket.getByRole("radio", { name: "Units" }).click();
  await ticket.getByLabel("Amount", { exact: true }).fill("20");
  const buy = ticket.getByRole("button", { name: "Long 20 units" });
  await expect(buy).toBeEnabled({ timeout: 30_000 });
  await expect(ticket.getByText("Average price")).toBeVisible();
  await buy.click();
  await acknowledgeRisks(taker);
  await confirmed(taker, "Long 20 units");
  const positions = taker.locator("table").filter({ hasText: "Liquidation" });
  await expect(positions).toContainText("Long");
  await expect(positions).toContainText("20");

  // A's ask was filled in part: 20 of 40 units remain, read from A's book on chain.
  await maker.getByRole("tab", { name: /^Orders/ }).click();
  await expect(ordersTable(maker).locator("tr", { hasText: "Sell" })).toContainText("20", { timeout: 30_000 });

  await positions.getByRole("button", { name: "Close" }).click();
  const close = taker.getByRole("dialog").getByRole("button", { name: /^Close [\d.]+ units$/ });
  await expect(close).toBeEnabled({ timeout: 30_000 });
  await close.click();
  await confirmed(taker, /^Close [\d.]+ units/);
  await expect(taker.getByText("No open position")).toBeVisible({ timeout: 30_000 });

  await taker.getByRole("button", { name: "Withdraw", exact: true }).click();
  const withdraw = taker.getByRole("dialog");
  await withdraw.getByRole("button", { name: "Max" }).click();
  await withdraw.getByRole("button", { name: "Withdraw test USDC" }).click();
  await confirmed(taker, /^Withdraw [\d,.]+ USDC/);

  await ordersTable(maker).getByRole("button", { name: "Cancel all" }).click();
  await confirmed(maker, "Cancel all orders");
  await expect(maker.getByText("No open orders")).toBeVisible({ timeout: 30_000 });
});
