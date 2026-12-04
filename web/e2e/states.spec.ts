import type { MarketState, PublicConfig } from "@ballmark/sdk/api-types";
import { expect, test } from "@playwright/test";
import { gotoMarket } from "./wallet";

// Blocked actions and failure states. Outages of the market service are simulated by intercepting its requests in
// the browser; the chain and the guardian keep running.

test("a wallet without SOL is told to get test funds before it creates an account", async ({ page }) => {
  await gotoMarket(page);
  await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
  await page.getByRole("button", { name: /Test wallet for this browser/ }).click();
  const ticket = page.getByRole("complementary", { name: "Trade" });
  await expect(ticket.getByRole("button", { name: "Create trading account" })).toBeDisabled();
  const reason = ticket.getByText(/^Needs [\d.]+ SOL for rent and fees: use the faucet$/);
  await expect(reason).toBeVisible();
  // The ticket reserves one line for a reason that appears without input; this one must fit it.
  expect((await reason.boundingBox())!.height, "the reason fits one line").toBeLessThanOrEqual(20);
});

test("when the market service stops answering, the last values stay and say they are delayed", async ({ page }) => {
  await gotoMarket(page);
  // Present once the book has loaded, whatever the deployment's orders are.
  await expect(page.getByRole("table", { name: "Order book" }).or(page.getByText("No resting orders"))).toBeVisible();
  await page.route("**/api/**", (route) => route.abort());
  await expect(page.getByText(/^Not updated: The market service cannot be reached/)).toBeVisible();
  // The network control in the navbar turns into a warning.
  await expect(page.getByRole("button", { name: /test network\. (Market data is delayed|The market service does not answer|Market data is unavailable)\./ })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // The chain still answers, so the values the market account holds are read from it.
  await expect(page.getByText(/The mark, the band, open interest and the oracle age are read from the chain\./)).toBeVisible();
});

test("a stale oracle shows the market as paused, not as open", async ({ page, request }) => {
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  const age = config.market.params.maxStalenessSlots + 1;
  await page.route("**/api/state", async (route) => {
    const res = await route.fetch();
    const state = (await res.json()) as MarketState;
    await route.fulfill({ response: res, json: { ...state, phase: "OPEN", oracleAgeSlots: age, lastOracleSlot: state.slot - age } });
  });
  await gotoMarket(page);
  await expect(page.getByRole("main").getByText("Paused", { exact: true })).toBeVisible();
  await expect(page.getByText(`The oracle has not updated for ${age.toLocaleString("en-US")} slots.`, { exact: false })).toBeVisible();
  await expect(page.getByRole("main").getByText("Open", { exact: true })).toHaveCount(0);
});

test("an answer that does not match the contract is not shown", async ({ page }) => {
  await page.route("**/api/state", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ phase: "OPEN" }) }));
  await gotoMarket(page);
  // The market header says what is missing; the network control, present on every page, says the data is unavailable.
  await expect(page.getByRole("main").getByText("Market state unavailable")).toBeVisible();
  await expect(page.getByRole("button", { name: /test network\. Market data is unavailable\./ })).toBeVisible();
  await expect(page.getByText(/sent data this app cannot read/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark", exact: true })).toHaveCount(0);
});

test("without its configuration the market page says it is unavailable", async ({ page }) => {
  await page.route("**/api/config", (route) => route.fulfill({ status: 503, body: "" }));
  await gotoMarket(page);
  await expect(page.getByRole("heading", { name: "Market unavailable" })).toBeVisible();
  await expect(page.getByText(/The market service cannot be reached right now/)).toBeVisible();
});

test("while the network is not identified, no page renders and nothing can be signed", async ({ page, request }) => {
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  const rpc = new URL(config.rpcUrl).origin;
  // The RPC node refuses the genesis hash request, so the app cannot tell which network it is on.
  await page.route((url) => url.origin === rpc, async (route) => {
    const body = route.request().method() === "POST" ? (route.request().postDataJSON() as { id?: unknown; method?: string } | null) : null;
    if (body?.method !== "getGenesisHash") return route.continue();
    await route.fulfill({ status: 503, headers: { "access-control-allow-origin": "*" }, body: "" });
  });
  await gotoMarket(page);
  await expect(page.getByRole("heading", { name: "Network not identified" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("complementary", { name: "Trade" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mark", exact: true })).toHaveCount(0);
});

test("a configuration that the chain does not confirm is refused, and nothing renders or can be signed", async ({ page }) => {
  // The market service names a market id that the market account on chain does not hold (SDK verifyChainConfig).
  await page.route("**/api/config", async (route) => {
    const res = await route.fetch();
    const config = (await res.json()) as PublicConfig;
    await route.fulfill({ response: res, json: { ...config, market: { ...config.market, id: String(BigInt(config.market.id) + 1n) } } });
  });
  await gotoMarket(page);
  await expect(page.getByRole("heading", { name: "This deployment's configuration does not match the chain" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("The market id is not the configured one.")).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Trade" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mark", exact: true })).toHaveCount(0);
});
