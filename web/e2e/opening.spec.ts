import { ORDER_FLAG } from "@ballmark/sdk";
import type { AuctionState, BookSnapshot, MarketState, PublicConfig } from "@ballmark/sdk/api-types";
import { expect, test } from "@playwright/test";
import { usdMillions, price, units } from "../src/lib/format";
import { operator, signIn } from "./operator";
import { gotoMarket, limitOrder, onboard, ticketOf } from "./wallet";

// Acceptance criterion 2 on a fresh market, before the opening: order entry works, taking is off with the reason
// shown, and after the operator opens the market the mark equals the auction price. It needs a market in the
// pre-opening phase (a new `pnpm bootstrap`) and the operator's test account in ADMIN_USER and ADMIN_PASSWORD; otherwise
// it skips.

test("before the opening orders rest and trading waits; the market opens at the auction price", async ({ browser, request }) => {
  const state = (await (await request.get("/api/state")).json()) as MarketState;
  test.skip(!operator || state.phase !== "PRE_OPENING", "needs ADMIN_USER, ADMIN_PASSWORD and a market in the pre-opening phase");
  test.setTimeout(240_000);
  const placeholder = BigInt(state.markPrice);

  const buyer = await (await browser.newContext()).newPage();
  const seller = await (await browser.newContext()).newPage();
  await onboard(buyer, "1000");
  await onboard(seller, "1000");

  // The ticket opens on Limit, and no limit price is pre-filled from the placeholder mark.
  const ticket = ticketOf(buyer);
  await expect(ticket.getByRole("radio", { name: "Limit" })).toHaveAttribute("aria-checked", "true");
  await expect(ticket.getByLabel("Limit price")).toHaveValue("");
  // The placeholder mark is not shown as a price.
  await expect(buyer.getByRole("button", { name: "Mark", exact: true })).toHaveCount(0);
  // Taking is off, with the reason next to the action.
  await ticket.getByRole("radio", { name: "Market" }).click();
  await ticket.getByRole("radio", { name: "Units" }).click();
  await ticket.getByLabel("Amount", { exact: true }).fill("5");
  await expect(ticket.getByText("Opens after the auction")).toBeVisible();

  // Crossing orders rest in both books.
  await limitOrder(buyer, "Long", placeholder + placeholder / 100n, "20", true);
  await limitOrder(seller, "Short", placeholder - placeholder / 100n, "20", true);

  // Other auction orders may rest too, so the matched quantity is read from the guardian.
  let auction = (await (await request.get("/api/auction")).json()) as AuctionState;
  await expect.poll(async () => BigInt((auction = (await (await request.get("/api/auction")).json()) as AuctionState).matchedQty), { timeout: 30_000 }).toBeGreaterThanOrEqual(20_000_000n);
  expect(auction.indicativePrice).not.toBeNull();
  // Before the opening the chart region shows the auction: the indicative price and the matched size.
  await expect(buyer.getByText(`${units(BigInt(auction.matchedQty), "floor")} units of resting orders match at this price.`)).toBeVisible({ timeout: 30_000 });
  await expect(buyer.getByText("Indicative opening price", { exact: true })).toBeVisible();
  await expect(buyer.getByTestId("indicative")).toHaveAttribute("title", `${price(BigInt(auction.indicativePrice!))} ($m)`);

  // The operator opens the market from its card on the operator page.
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  await signIn(buyer);
  await buyer.getByRole("list", { name: "Markets" }).getByRole("link", { name: config.market.player.name, exact: true }).click();
  await expect(buyer).toHaveURL(`/admin/markets/${config.market.slug}`);
  await buyer.getByRole("button", { name: `Open the market at ${usdMillions(BigInt(auction.indicativePrice!))}` }).click();
  await buyer.getByRole("dialog", { name: "Open the market?" }).getByRole("button", { name: "Open the market" }).click();
  await expect(buyer.getByRole("dialog")).toHaveCount(0, { timeout: 60_000 });

  // The guardian answers /state from a short cache, so the phase is read until it shows the opening.
  let after = (await (await request.get("/api/state")).json()) as MarketState;
  await expect.poll(async () => (after = (await (await request.get("/api/state")).json()) as MarketState).phase, { timeout: 10_000 }).toBe("OPEN");
  // The guardian caches the auction answer for 2 s.
  let opened = (await (await request.get("/api/auction")).json()) as AuctionState;
  await expect.poll(async () => (opened = (await (await request.get("/api/auction")).json()) as AuctionState).openingPrice, { timeout: 10_000 }).not.toBeNull();
  expect(after.phase).toBe("OPEN");
  expect(opened.openingPrice).toBe(auction.indicativePrice);
  expect(after.markPrice).toBe(opened.openingPrice);

  await gotoMarket(buyer);
  await expect(buyer.getByRole("button", { name: "About the mark" })).toBeVisible();
  await expect(buyer.getByTestId("mark")).toHaveAttribute("title", `${price(BigInt(after.markPrice))} ($m)`);
  await expect(buyer.getByRole("main").getByText("Open", { exact: true })).toBeVisible();
  // Auction orders do not fill by themselves; the page says how many units can be taken at the opening price.
  const book = (await (await request.get("/api/book")).json()) as BookSnapshot;
  const mark = BigInt(after.markPrice);
  const crossing = book.orders
    .filter((o) => o.flags & ORDER_FLAG.PRICE_IMPROVE && (o.side === "bid" ? BigInt(o.price) >= mark : BigInt(o.price) <= mark))
    .reduce((sum, o) => sum + BigInt(o.qty), 0n);
  expect(crossing).toBeGreaterThanOrEqual(40_000_000n);
  await expect(buyer.getByText(`Auction orders do not fill by themselves: resting orders for ${units(crossing, "floor")} units fill at this price now`, { exact: false })).toBeVisible();
});
