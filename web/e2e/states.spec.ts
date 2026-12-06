import type { MarketState, PublicConfig } from "@ballmark/sdk/api-types";
import { expect, test } from "@playwright/test";
import { gotoMarket } from "./wallet";

// Blocked actions and failure states. Outages of the market service are simulated by intercepting its requests in
// the browser; the chain and the guardian keep running.

test("a new wallet without funds gets the faucet as its next step, in the ticket and in the steps", async ({ page }) => {
  await gotoMarket(page);
  await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
  await page.getByRole("button", { name: /Test wallet for this browser/ }).click();
  const ticket = page.getByRole("complementary", { name: "Trade" });
  await expect(ticket.getByRole("button", { name: "Get test funds" })).toBeEnabled();
  const note = ticket.getByText(/^Step 2 of 4: /);
  await expect(note).toBeVisible();
  // The ticket reserves one line under its button; the step's note must fit it.
  expect((await note.boundingBox())!.height, "the note fits one line").toBeLessThanOrEqual(20);
  const steps = page.getByRole("list", { name: "Steps before your first trade" });
  await expect(steps.locator('[aria-current="step"]')).toContainText("Get test funds");
  // The faucet is offered once: the account panel does not repeat the ticket's button.
  await expect(page.getByRole("button", { name: "Get test funds" })).toHaveCount(1);
});

test("when the market service stops answering, one notice explains it and the last values stay", async ({ page }) => {
  await gotoMarket(page);
  await expect(page.getByRole("table", { name: "Order book" })).toBeVisible();
  await page.route("**/api/**", (route) => route.abort());
  // One problem, explained once: the frame's notice, and no region repeats it.
  await expect(page.getByText(/^The market service is not answering\./)).toHaveCount(1);
  await expect(page.getByText(/Not updated|cannot be reached/)).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Order book" })).toBeVisible();
  // The network control in the navbar turns into a warning.
  await expect(page.getByRole("button", { name: /test network\. (Market data is delayed|The market service does not answer|Market data is unavailable)\./ })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("a stale oracle shows the market as paused, not as open", async ({ page, request }) => {
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  const age = config.market.params.maxStalenessSlots + 1;
  await page.route("**/api/m/*/state", async (route) => {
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
  await page.route("**/api/m/*/state", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ phase: "OPEN" }) }));
  await gotoMarket(page);
  // The market header says what is missing; the network control, present on every page, says the data is unavailable.
  await expect(page.getByRole("main").getByText("Market state unavailable")).toBeVisible();
  await expect(page.getByRole("button", { name: /test network\. Market data is unavailable\./ })).toBeVisible();
  await expect(page.getByText(/sent data this app cannot read/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark", exact: true })).toHaveCount(0);
});

test("without its configuration the market page says it is unavailable", async ({ page }) => {
  await page.route("**/api/m/*/config", (route) => route.fulfill({ status: 503, body: "" }));
  await gotoMarket(page);
  await expect(page.getByRole("heading", { name: "Market unavailable" })).toBeVisible();
  // The cause is the outage, explained once by the frame's notice.
  await expect(page.getByText(/^The market service is not answering\./)).toHaveCount(1);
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
  await page.route("**/api/m/*/config", async (route) => {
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
