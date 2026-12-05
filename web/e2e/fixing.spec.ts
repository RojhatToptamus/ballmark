import type { BookSnapshot, MarketState, PublicConfig, TransferClaimView } from "@ballmark/sdk/api-types";
import { expect, type Page, test } from "@playwright/test";
import { aggregate, type Level } from "../src/lib/book";
import { fixed, units } from "../src/lib/format";
import { acknowledgeRisks, confirmed, limitOrder, onboard, submitTake, ticketOf } from "./wallet";

// Acceptance criterion 5 with real transactions: a transfer fixing that doubles the mark liquidates a short that
// holds only its initial margin, and auto-deleveraging reduces the long on the other side. Both users see what
// happened, with transaction links. The fee goes the whole way: submitted to UMA on a local fork of Sepolia, the
// challenge period passed by moving the fork's clock, settled, published to Wormhole, signed by the local test guardian
// and delivered to the market's feed by the guardian (`pnpm demo:localnet --uma`). The fixing moves the mark for good,
// so the test runs only when E2E_FIXING=1, ADMIN_TOKEN and E2E_FORK_CONTROL are set, on an open market without a
// transfer in progress.

const token = process.env.ADMIN_TOKEN;
const control = process.env.E2E_FORK_CONTROL;
const E6 = 1_000_000n;
// The order book's default grouping step in E6: precision 0.0001 (STEP[4] in OrderBook.tsx).
const BOOK_STEP = 100n;

async function marketShort(page: Page, amount: "Max" | string) {
  const ticket = ticketOf(page);
  await ticket.getByRole("radio", { name: "Market" }).click();
  await ticket.getByRole("radio", { name: "Short" }).click();
  if (amount === "Max") {
    await ticket.getByRole("radio", { name: "USDC" }).click();
    await ticket.getByRole("group", { name: "Share of the amount you can open" }).getByRole("button", { name: "Max" }).click();
  } else {
    await ticket.getByRole("radio", { name: "Units" }).click();
    await ticket.getByLabel("Amount", { exact: true }).fill(amount);
  }
  const short = ticket.getByRole("button", { name: /^Short [\d.,]+ units$/ });
  await expect(short).toBeEnabled({ timeout: 30_000 });
  const title = (await short.textContent())!;
  await submitTake(page, ticket, short, title, () => acknowledgeRisks(page));
  await confirmed(page, title);
}

async function activityRow(page: Page, event: string) {
  await page.getByRole("tab", { name: "Activity" }).click();
  const row = page.getByRole("tabpanel").locator("tr", { hasText: event }).first();
  await expect(row).toBeVisible({ timeout: 60_000 });
  return row;
}

test("a fixing that doubles the mark liquidates a minimal short and reduces the long by ADL", async ({ browser, request }) => {
  const state = (await (await request.get("/api/state")).json()) as MarketState;
  test.skip(!token || !control || process.env.E2E_FIXING !== "1", "moves the mark for good; set E2E_FIXING=1, ADMIN_TOKEN and E2E_FORK_CONTROL (pnpm demo:localnet --uma) to run it");
  test.skip(state.phase !== "OPEN" || state.activeClaimId !== null, "the market must be open with no transfer in progress");
  test.setTimeout(900_000);
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  const mark = BigInt(state.markPrice);

  const long = await (await browser.newContext()).newPage();
  const minimal = await (await browser.newContext()).newPage();
  const covered = await (await browser.newContext()).newPage();
  await onboard(long, "1000");
  await onboard(minimal, "60");
  await onboard(covered, "500");

  // The long rests a bid one millionth above the mark, so it is the best bid; both shorts sell into it, one with
  // everything it can open.
  await limitOrder(long, "Long", mark + 1n, "40", true);
  // Max uses the depth of the book this page last read: wait until it shows the long's 40-unit bid. At the book's
  // default precision (0.0001) that level also holds every other bid that rounds to the same price, for example
  // auction orders left from the opening, which show at the mark. So the test expects the level as the guardian's
  // book groups it once the long's order is in that book.
  let level: Level | undefined;
  await expect
    .poll(async () => {
      const book = (await (await request.get("/api/book")).json()) as BookSnapshot;
      if (!book.orders.some((o) => o.side === "bid" && BigInt(o.price) === mark + 1n && BigInt(o.qty) === 40n * E6)) return false;
      level = aggregate(book.orders, BOOK_STEP, book.band, null, BigInt(book.markPrice)).bids.find((l) => l.price === ((mark + 1n) / BOOK_STEP) * BOOK_STEP);
      return level !== undefined;
    }, { timeout: 30_000 })
    .toBe(true);
  const bidLevel = minimal
    .getByRole("table", { name: "Order book" })
    .getByRole("row")
    .filter({ has: minimal.getByRole("cell", { name: fixed(level!.price, 4), exact: true }) })
    .filter({ has: minimal.getByRole("cell", { name: units(level!.qty), exact: true }) });
  await expect(bidLevel.first()).toBeVisible({ timeout: 30_000 });
  await marketShort(minimal, "Max");
  await marketShort(covered, "10");

  // A claim at twice the mark, proposed through the API and submitted to UMA on the operator page. Nobody disputes it:
  // the fork's clock passes the challenge period, and the guardian settles, publishes and delivers the fee.
  const fee = (mark * 2n).toString();
  const proposal = await request.post("/api/fixings", {
    data: { player: config.market.player.name, feeEur: fee, source: "Browser test", proposer: "Browser test", documentBase64: Buffer.from("Browser test filing.\n").toString("base64"), documentContentType: "text/plain" },
  });
  expect(proposal.ok(), await proposal.text()).toBe(true);
  const claim = (await proposal.json()) as TransferClaimView;

  const admin = await (await browser.newContext()).newPage();
  await admin.goto("/admin");
  await admin.getByRole("textbox", { name: "Admin token" }).fill(token!);
  await admin.getByRole("button", { name: "Use token" }).click();
  await admin.getByRole("article").filter({ hasText: "Browser test" }).last().getByRole("button", { name: "Submit to UMA" }).click();
  const confirm = admin.getByRole("dialog", { name: "Submit this transfer fee to UMA?" });
  await confirm.getByLabel(/I compared the official document/).check();
  await confirm.getByRole("button", { name: /^Assert €[\d.]+m on UMA$/ }).click();
  await expect(confirm).toHaveCount(0, { timeout: 60_000 });

  // During the challenge period the long's page names it, and the market stays open.
  await expect(long.getByRole("region", { name: "Transfer fixing" })).toContainText("Challenge period on UMA", { timeout: 60_000 });
  const passed = await request.post(`${control}/advance`, { data: { seconds: 7_201 } });
  expect(passed.ok(), await passed.text()).toBe(true);

  // The banner follows the carry on the long's page. Settling, publishing, the test guardian's signature and the
  // delivery to Solana are several relay rounds; on a small CI runner they take longer than a minute.
  await expect(long.getByRole("region", { name: "Transfer fixing" })).toContainText("Transfer fixing in progress", { timeout: 300_000 });
  await expect
    .poll(async () => ((await (await request.get(`/api/fixings/${claim.id}`)).json()) as TransferClaimView).status, { timeout: 600_000, intervals: [5_000] })
    .toBe("DONE");

  // The minimal short was liquidated and sees it, with the transaction.
  const liquidated = await activityRow(minimal, "Liquidation");
  await expect(liquidated.getByRole("link")).toHaveAttribute("href", /explorer\.solana\.com\/tx\//);
  await minimal.getByRole("tab", { name: /^Positions/ }).click();
  await expect(minimal.getByText("No open position")).toBeVisible({ timeout: 30_000 });

  // The long was reduced by auto-deleveraging in the same transaction, and sees it.
  const reduced = await activityRow(long, "Auto-deleveraging");
  await expect(reduced).toContainText(/Long reduced from [\d.,]+ to [\d.,]+ units/);
  await expect(reduced.getByRole("link")).toHaveAttribute("href", /explorer\.solana\.com\/tx\//);

  // The covered short survived the move and keeps its position.
  await covered.getByRole("tab", { name: /^Positions/ }).click();
  await expect(covered.getByRole("tabpanel").locator("tr", { hasText: "Short" })).toBeVisible();
});
