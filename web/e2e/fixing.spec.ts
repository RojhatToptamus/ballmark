import type { Activity, MarketState, Page as ApiPage, PublicConfig, TransferClaimView } from "@ballmark/sdk/api-types";
import { expect, test } from "@playwright/test";
import { gotoMarket, onboard } from "./wallet";

// What a user sees during a transfer fixing: the "Transfer fixing" banner from the challenge period to the walk, and
// the Liquidation and Auto-deleveraging rows with transaction links in Activity. The guardian's answers are replaced
// in the browser (GET /state, /fixings/:id, /accounts/:owner/activity), so the market stays as it is and the test can
// run beside the others. The fixing itself (walk, liquidation, ADL, their activity entries) runs on chain in test:e2e.

const CLAIM = "browser-test-claim";
// A signature-shaped base58 string: the rows link it to the explorer, nothing reads it from chain.
const SIG = "5".repeat(87);

function claim(state: MarketState, carrying: boolean): TransferClaimView {
  const now = Math.floor(Date.now() / 1000);
  return {
    id: CLAIM, player: "Demo Player", feeUsd: (BigInt(state.markPrice) * 2n).toString(), source: "Browser test", proposer: "Browser test",
    proposedAt: new Date().toISOString(), document: { url: null, sha256: "0".repeat(64), bytes: 21, contentType: "text/plain", fetchedAt: new Date().toISOString() },
    status: carrying ? "CARRYING" : "UNDER_REVIEW", history: [],
    execution: carrying ? { fromMark: state.markPrice, startedSlot: state.slot, finishedSlot: null, steps: 3 } : null,
    uma: { assertionId: `0x${"ab".repeat(32)}`, asserter: `0x${"cd".repeat(20)}`, assertedAt: now - 60, challengeEndsAt: now + 7_140, txHash: `0x${"ef".repeat(32)}`,
      block: 1, disputed: false, wormholeSequence: carrying ? "0" : null, delivered: carrying },
  };
}

test("the fixing banner follows the claim from the challenge period to the walk", async ({ page, request }) => {
  let carrying = false;
  await page.route("**/api/m/*/state", async (route) => {
    const res = await route.fetch(), state = (await res.json()) as MarketState;
    await route.fulfill({ response: res, json: { ...state, phase: carrying ? "FIXING_CARRYING" : "OPEN", activeClaimId: CLAIM } });
  });
  await page.route(`**/api/m/*/fixings/${CLAIM}`, async (route) => {
    const state = (await (await request.get("/api/state")).json()) as MarketState;
    await route.fulfill({ json: claim(state, carrying) });
  });
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  await gotoMarket(page);
  const banner = page.getByRole("region", { name: "Transfer fixing" });
  await expect(banner).toContainText("Challenge period on UMA");
  await expect(banner).toContainText("The market trades as usual.");
  await expect(banner.getByRole("link", { name: /^Demo Player, \$[\d.]+m$/ })).toHaveAttribute("href", `/markets/${config.market.slug}/transfers/${CLAIM}`);
  carrying = true;
  await expect(banner).toContainText("Transfer fixing in progress", { timeout: 30_000 });
  await expect(banner).toContainText("New positions are off on-chain.");
});

test("a liquidation and an auto-deleveraging show in Activity with their transactions", async ({ page }) => {
  await onboard(page, "100");
  const entries: Activity[] = [
    { id: "t-liq", signature: SIG, slot: 1, blockTime: Math.floor(Date.now() / 1000), type: "liquidation", qty: "60000000", qtyKind: "units", fee: "1200000", shortfall: "0", markPrice: "2000000" },
    { id: "t-adl", signature: SIG, slot: 1, blockTime: Math.floor(Date.now() / 1000), type: "adl", side: "long", qtyBefore: "40000000", qtyAfter: "30000000", markPrice: "2000000" },
  ];
  await page.route("**/api/m/*/accounts/*/activity*", async (route) => {
    const res = await route.fetch(), real = (await res.json()) as ApiPage<Activity>;
    await route.fulfill({ response: res, json: { ...real, items: [...entries, ...real.items] } });
  });
  await gotoMarket(page);
  await page.getByRole("tab", { name: "Activity" }).click();
  const panel = page.getByRole("tabpanel");
  const liquidation = panel.locator("tr", { hasText: "Liquidation" }).first();
  await expect(liquidation).toContainText("60 units at mark");
  await expect(liquidation.getByRole("link")).toHaveAttribute("href", /explorer\.solana\.com\/tx\//);
  const adl = panel.locator("tr", { hasText: "Auto-deleveraging" }).first();
  await expect(adl).toContainText(/Long reduced from 40 to 30 units/);
  await expect(adl.getByRole("link")).toHaveAttribute("href", /explorer\.solana\.com\/tx\//);
});
