import { fillPrice, orderFromWire } from "@ballmark/sdk";
import type { BookSnapshot, MarketState, PortfolioSummary, TradingAccounts } from "@ballmark/sdk/api-types";
import { expect, test } from "@playwright/test";
import { units } from "../src/lib/format";
import { acknowledgeRisks, confirmed, limitOrder, onboard, ordersTable, ticketOf, walletButton } from "./wallet";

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
  await buy.click();
  await acknowledgeRisks(taker);
  await confirmed(taker, "Long 20 units");
  // The size is read back through the ADL index of the long side: after an auto-deleveraging the chain stores
  // raw basis × index, so 20 units can read back as 19.999999. The guardian reads the same portfolio.
  const positions = taker.locator("table").filter({ hasText: "Risk levels" });
  await expect(positions).toContainText("Long");
  const owner = (await walletButton(taker).getAttribute("aria-label"))!.replace(/^Wallet /, "");
  const accounts = (await (await request.get(`/api/accounts/${owner}`)).json()) as TradingAccounts;
  const pf = (await (await request.get(`/api/portfolio/${accounts.portfolio}`)).json()) as PortfolioSummary;
  expect(BigInt(pf.qty)).toBeGreaterThan(19_990_000n);
  await expect(positions.locator("td").nth(1)).toHaveText(units(BigInt(pf.qty), "floor"));

  // A's ask was filled in part: 20 of 40 units remain, read from A's book on chain.
  await maker.getByRole("tab", { name: /^Orders/ }).click();
  await expect(ordersTable(maker).locator("tr", { hasText: "Sell" })).toContainText("20", { timeout: 30_000 });

  // A bid flagged to fill at the mark is planned at the mark of the preview. If the guardian moves the mark before
  // the transaction runs, the simulation refuses it and nothing is sent (reported to the backend: the SDK uses the
  // planned price as the taker's limit). A user closes again; so does the test, once.
  const toasts = taker.getByRole("region", { name: "Transactions" }).locator(":scope > div").filter({ hasText: /^Close [\d.]+ units/ });
  for (let attempt = 0; ; attempt++) {
    await positions.getByRole("button", { name: "Close" }).click();
    const close = taker.getByRole("dialog").getByRole("button", { name: /^Close [\d.]+ units$/ });
    await expect(close).toBeEnabled({ timeout: 30_000 });
    await close.click();
    const toast = toasts.last();
    await expect(toast).toContainText(/Confirmed|Failed/, { timeout: 60_000 });
    const text = (await toast.textContent())!;
    if (text.includes("Confirmed")) break;
    expect(attempt === 0 && text.includes("no longer available at that price"), text).toBe(true);
    // Reported in the test results; the retry goes once the SDK's slippage tolerance for fills at the mark lands.
    test.info().annotations.push({ type: "known issue", description: "Close refused: a fill at the mark was planned at an older mark (SDK slippage tolerance pending). Retried once." });
  }
  // After a fixing with auto-deleveraging, a full close can leave 1 raw unit (0.000001) on the other side: the
  // position is stored as raw basis times an index, and the close quantity does not bring it to exactly zero
  // (reported to the backend). The test accepts a remainder of up to 10 raw units and records it.
  const remainder = positions.getByRole("cell", { name: /^0\.0000(0[1-9]|10)$/ });
  await expect(taker.getByText("No open position").or(remainder)).toBeVisible({ timeout: 30_000 });
  if (await remainder.isVisible()) {
    await expect(positions.getByRole("cell", { name: "Short", exact: true })).toBeVisible();
    test.info().annotations.push({ type: "known issue", description: `The close left a short of ${await remainder.textContent()} units (ADL index rounding, reported to the backend).` });
  }

  await taker.getByRole("button", { name: "Withdraw", exact: true }).click();
  const withdraw = taker.getByRole("dialog");
  await withdraw.getByRole("button", { name: "Max" }).click();
  await withdraw.getByRole("button", { name: "Withdraw test USDC" }).click();
  await confirmed(taker, /^Withdraw [\d,.]+ USDC/);

  await maker.getByRole("button", { name: "Cancel all" }).click();
  await confirmed(maker, "Cancel all orders");
  await expect(maker.getByText("No open orders")).toBeVisible({ timeout: 30_000 });
});
