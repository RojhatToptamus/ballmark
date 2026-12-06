import { fillPrice, orderFromWire } from "@ballmark/sdk";
import type { BookSnapshot, MarketState, PortfolioSummary, TradingAccounts } from "@ballmark/sdk/api-types";
import { expect, test } from "@playwright/test";
import { units } from "../src/lib/format";
import { acknowledgeRisks, confirmed, limitOrder, onboard, ordersTable, submitTake, ticketOf, walletButton } from "./wallet";

// Two test wallets in two browser contexts trade through the order book with real transactions on localnet. Wallet A
// rests orders, wallet B takes part of A's ask, closes and withdraws, and A cancels the rest. The market must be open.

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
  await submitTake(taker, ticket, buy, "Long 20 units", () => acknowledgeRisks(taker));
  await confirmed(taker, "Long 20 units");
  // The size is read back through the ADL index of the long side: after an auto-deleveraging the chain stores
  // raw basis × index, so 20 units can read back as 19.999999. The guardian reads the same portfolio.
  const positions = taker.locator("table").filter({ hasText: "Risk levels" });
  await expect(positions).toContainText("Long");
  const owner = (await walletButton(taker).getAttribute("aria-label"))!.replace(/^Wallet /, "");
  const accounts = (await (await request.get(`/api/accounts/${owner}`)).json()) as TradingAccounts;
  const pf = (await (await request.get(`/api/portfolio/${accounts.portfolio}`)).json()) as PortfolioSummary;
  expect(BigInt(pf.qty)).toBeGreaterThan(19_990_000n);
  await expect(positions.locator("td").first()).toHaveText(`Long ${units(BigInt(pf.qty), "floor")} units`);

  // A's ask was filled in part: 20 of 40 units remain, read from A's book on chain.
  await maker.getByRole("tab", { name: /^Orders/ }).click();
  await expect(ordersTable(maker).locator("tr", { hasText: "Sell" })).toContainText("20", { timeout: 30_000 });

  // The close fills at most the mark plus the SDK's slippage tolerance for orders that fill at the mark. The SDK's
  // previewClose plans each fill as the core executes it, so after an auto-deleveraging it ends at exactly zero.
  await positions.getByRole("button", { name: "Close" }).click();
  const dialog = taker.getByRole("dialog", { name: "Close position" });
  const close = dialog.getByRole("button", { name: /^Close [\d.]+ units$/ });
  await expect(close).toBeEnabled({ timeout: 30_000 });
  // Closing a long sells: the preview names the lowest price the fills accept.
  await expect(dialog.getByRole("button", { name: "Lowest price accepted (€m)" })).toBeVisible();
  await submitTake(taker, dialog, close, /^Close [\d.]+ units/);
  await confirmed(taker, /^Close [\d.]+ units/);
  await expect(taker.getByText("No open position")).toBeVisible({ timeout: 30_000 });

  await taker.getByRole("button", { name: "Withdraw", exact: true }).click();
  const withdraw = taker.getByRole("dialog");
  await withdraw.getByRole("button", { name: "Max" }).click();
  await withdraw.getByRole("button", { name: "Withdraw test USDC" }).click();
  await confirmed(taker, /^Withdraw [\d,.]+ USDC/);

  await maker.getByRole("button", { name: "Cancel all" }).click();
  await confirmed(maker, "Cancel all orders");
  await expect(maker.getByText("No open orders")).toBeVisible({ timeout: 30_000 });
});

test("the ticket's Max on the other side closes the whole position at exactly zero", async ({ browser, request }) => {
  test.setTimeout(240_000);
  const state = (await (await request.get("/api/state")).json()) as MarketState;
  expect(state.phase, "the market must be open for this test").toBe("OPEN");
  const book = (await (await request.get("/api/book")).json()) as BookSnapshot;
  const mark = BigInt(state.markPrice), band = { low: BigInt(state.band.low), high: BigInt(state.band.high) };
  const fills = book.orders.filter((o) => o.side === "ask").map((o) => fillPrice(orderFromWire(o), { markPrice: mark, band, slot: BigInt(book.slot) }));
  const bestAsk = fills.reduce<bigint>((best, p) => (p !== null && p < best ? p : best), band.high + 1n);
  const floor = bestAsk > mark + 1n ? mark : band.low;
  expect(bestAsk > floor + 1n, "the book leaves no takeable price below the best ask").toBe(true);
  const askPrice = floor + (bestAsk - floor) / 2n;
  // Two bids at different prices, so the close fills more than one order. After auto-deleveraging each fill rounds
  // the raw basis, which is where a plain plan used to end one raw unit beyond zero.
  const bidHigh = band.low + (askPrice - band.low) / 2n, bidLow = band.low + (bidHigh - band.low) / 2n;

  const maker = await (await browser.newContext()).newPage();
  const taker = await (await browser.newContext()).newPage();
  await onboard(maker, "1000");
  await limitOrder(maker, "Short", askPrice, "10", true);
  await limitOrder(maker, "Long", bidHigh, "6", false);
  await limitOrder(maker, "Long", bidLow, "6", false);

  await onboard(taker, "1000");
  const ticket = ticketOf(taker);
  await ticket.getByRole("radio", { name: "Units" }).click();
  await ticket.getByLabel("Amount", { exact: true }).fill("10");
  const buy = ticket.getByRole("button", { name: "Long 10 units" });
  await expect(buy).toBeEnabled({ timeout: 30_000 });
  await submitTake(taker, ticket, buy, "Long 10 units", () => acknowledgeRisks(taker));
  await confirmed(taker, "Long 10 units");
  const positions = taker.locator("table").filter({ hasText: "Risk levels" });
  await expect(positions).toContainText("Long", { timeout: 30_000 });

  // Short on the ticket reduces the long; Max is the position's exact close quantity.
  await ticket.getByRole("radio", { name: "Short" }).click();
  await ticket.getByRole("group", { name: "Share of your position" }).getByRole("button", { name: "Max" }).click();
  const close = ticket.getByRole("button", { name: /^Close [\d.]+ units of your long$/ });
  await expect(close).toBeEnabled({ timeout: 30_000 });
  await expect(ticket.getByRole("button", { name: "Lowest price accepted (€m)" })).toBeVisible();
  await submitTake(taker, ticket, close, /^Close [\d.]+ units of your long/);
  await confirmed(taker, /^Close [\d.]+ units of your long/);
  await expect(taker.getByText("No open position")).toBeVisible({ timeout: 30_000 });

  // The maker's bid that the close did not fill stays in the book, like orders of earlier runs; the first test is
  // built to work with any orders that rest.
});
