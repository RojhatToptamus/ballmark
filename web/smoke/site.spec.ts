import type { AuctionState, BookSnapshot, MarketState, PublicConfig } from "@ballmark/sdk/api-types";
import { expect, type Page, test } from "@playwright/test";
import { price, units } from "../src/lib/format";

// What a visitor sees on the deployed site, read only: the release, the markets index, the market page with its
// headline price, order book and chart (the opening auction before the opening), the transfers page, a test wallet that connects without funds, and no
// script error on the way. The market's phase decides what the headline shows.

const expectSha = process.env.EXPECT_SHA;

/** Page errors and console errors, except the guardian's own "delayed" warnings, which have their own check. */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(`console error: ${m.text()}`); });
  return errors;
}

test("the site serves the expected release", async ({ request }) => {
  const res = await request.get("/release.json", { headers: { "cache-control": "no-cache" } });
  expect(res.ok()).toBe(true);
  const release = (await res.json()) as { sha: string; release: string };
  if (expectSha) expect(release.sha).toBe(expectSha);
  expect(release.release).toMatch(/^\d{14}-[0-9a-f]{12}$/);
});

test("the API answers: healthy guardian, fresh oracle, configuration, book", async ({ request }) => {
  const health = (await (await request.get("/api/health")).json()) as { ok: boolean };
  expect(health.ok).toBe(true);
  const state = (await (await request.get("/api/state")).json()) as MarketState;
  expect(state.oracleAgeSlots).toBeLessThan(600);
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  expect(config.market.address).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  const book = (await (await request.get("/api/book")).json()) as BookSnapshot;
  expect(Array.isArray(book.orders)).toBe(true);
});

test("the markets index lists the market and opens its page with price, book and chart or auction", async ({ page, request }) => {
  const errors = watchErrors(page);
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  const state = (await (await request.get("/api/state")).json()) as MarketState;
  const book = (await (await request.get("/api/book")).json()) as BookSnapshot;
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Markets");
  await page.getByRole("table").getByRole("link", { name: config.market.player.name }).click();
  await expect(page).toHaveURL(new RegExp(`/markets/${config.market.slug}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(config.market.player.name);
  if (state.phase === "PRE_OPENING") await expect(page.getByText("Indicative opening price", { exact: true })).toBeVisible();
  else await expect(page.getByRole("button", { name: "About the mark" })).toBeVisible();
  // The data is live, not delayed, and the configuration matches the chain (otherwise nothing renders).
  await expect(page.getByRole("button", { name: /, test network\. Live\. Connection details$/ })).toBeVisible();
  // The book keeps its table in every state; an empty book names its empty sides.
  const table = page.getByRole("table", { name: "Order book" });
  await expect(table).toBeVisible();
  if (book.orders.length > 0) await expect(table.getByRole("row").nth(1)).toBeVisible();
  else {
    await expect(table.getByText("No sell orders", { exact: true })).toBeVisible();
    await expect(table.getByText("No buy orders", { exact: true })).toBeVisible();
  }
  if (state.phase === "PRE_OPENING") {
    // Before the opening the chart region shows the opening auction, read from GET /auction: the indicative price (or
    // its absence) and the resting size on each side. The placeholder mark is not drawn, so there is no chart.
    const auction = (await (await request.get("/api/auction")).json()) as AuctionState;
    const indicative = page.getByTestId("indicative");
    if (auction.indicativePrice) await expect(indicative).toHaveAttribute("title", `${price(BigInt(auction.indicativePrice))} ($m)`);
    else await expect(indicative).toHaveText("No price yet");
    const facts = page.getByRole("region", { name: "Price chart" });
    await expect(facts.getByText("Bids resting", { exact: true })).toBeVisible();
    await expect(facts.getByText(`${units(BigInt(auction.bidQty), "floor")} units`).first()).toBeVisible();
    await expect(facts.getByText(`${units(BigInt(auction.askQty), "floor")} units`).last()).toBeVisible();
    await expect(page.getByRole("heading", { name: "How the opening works" })).toBeVisible();
    await expect(page.locator("canvas")).toHaveCount(0);
  } else await expect(page.locator("canvas").first()).toBeVisible();
  await expect(page.getByText("does not match the chain")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the transfers page, the documentation and an unknown route render", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/transfers");
  await expect(page.getByRole("button", { name: "Propose a transfer" })).toBeVisible();
  await page.goto("/docs/transfer-fees");
  await expect(page.getByRole("heading", { level: 1, name: "Transfer fees" })).toBeVisible();
  await page.goto("/markets/999999");
  await expect(page.getByRole("heading", { name: "Market not found" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a test wallet connects without funds; nothing is sent", async ({ page, request }) => {
  const errors = watchErrors(page);
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  await page.goto(`/markets/${config.market.slug}`);
  await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
  await page.getByRole("button", { name: /Test wallet for this browser/ }).click();
  await expect(page.getByRole("button", { name: /^Wallet [1-9A-HJ-NP-Za-km-z]{32,44}$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Get test funds" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Trade" })).toBeVisible();
  expect(errors).toEqual([]);
});
