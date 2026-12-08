import type { MarketSummary, PublicConfig, TransferClaimView } from "@ballmark/sdk/api-types";
import { expect, test } from "@playwright/test";
import { operator, signInRequest } from "./operator";

// A claim's address names its market (/markets/:slug/transfers/:id), so a direct link shows the claim to a new visitor
// whatever the guardian's default market is. The test proposes a transfer in a market other than the default one from
// the Transfers page, opens the address the form leads to in a fresh browser context, and checks that the old address
// (/transfers/:id) is not a page. Needs a second market (`pnpm markets:create`); otherwise it skips. With ADMIN_USER
// and ADMIN_PASSWORD set, the proposal is dropped at the end.

test("a claim of a second market opens by direct link in a new browser; the old address is not a page", async ({ page, browser, request }) => {
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  const markets = (await (await request.get("/api/markets")).json()) as MarketSummary[];
  const other = markets.find((m) => m.slug !== config.market.slug);
  test.skip(!other, "needs a second market");
  const name = other!.player.name;
  let claimId: string | null = null;

  try {
    await page.goto("/transfers");
    await page.getByRole("button", { name: /^Market: / }).click();
    await page.getByRole("menuitemradio", { name }).click();
    await expect(page.getByRole("button", { name: `Market: ${name}` })).toBeVisible();
    await page.getByRole("button", { name: "Propose a transfer" }).click();
    const form = page.getByRole("dialog", { name: "Propose a transfer" });
    await expect(form).toContainText(name);
    await form.getByLabel("Transfer fee").fill("4000000");
    await form.getByLabel("Published by").fill("Test filing");
    await form.getByLabel("Proposed by").fill("Browser test");
    await form.getByLabel("Official document file").setInputFiles({ name: "filing.txt", mimeType: "text/plain", buffer: Buffer.from("Test filing: fixed fee USD 4,000,000.\n") });
    await form.getByRole("button", { name: "Submit proposal" }).click();

    // The form leads to the claim's page under its market.
    const address = new RegExp(`/markets/${other!.slug}/transfers/([^/]+)$`);
    await expect(page).toHaveURL(address);
    claimId = decodeURIComponent(page.url().match(address)![1]);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${name}, $4.00m`);
    // The Transfers list of that market links to the same address.
    await page.getByRole("link", { name: "All transfers" }).click();
    await expect(page.getByRole("button", { name: `Market: ${name}` })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "$4.00m" }).getByRole("link", { name }).first()).toHaveAttribute("href", `/markets/${other!.slug}/transfers/${claimId}`);

    // A new visitor, with nothing selected, opens the link directly.
    const context = await browser.newContext();
    const visitor = await context.newPage();
    await visitor.goto(`/markets/${other!.slug}/transfers/${encodeURIComponent(claimId)}`);
    await expect(visitor.getByRole("heading", { level: 1 })).toHaveText(`${name}, $4.00m`);
    await expect(visitor.getByText("Browser test", { exact: true }).first()).toBeVisible();
    await expect(visitor.getByRole("link", { name: "Transfers", exact: true })).toHaveAttribute("data-active", "true");

    // The old address is not a page, and a claim under another market is not found there.
    await visitor.goto(`/transfers/${encodeURIComponent(claimId)}`);
    await expect(visitor.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await visitor.goto(`/markets/${config.market.slug}/transfers/${encodeURIComponent(claimId)}`);
    await expect(visitor.getByText("Transfer not found")).toBeVisible();
    await visitor.goto(`/markets/no-such-market/transfers/${encodeURIComponent(claimId)}`);
    await expect(visitor.getByText("Market not found")).toBeVisible();
    await context.close();
  } finally {
    if (claimId && operator) {
      await signInRequest(request);
      const res = await request.post(`/api/m/${other!.slug}/fixings/${encodeURIComponent(claimId)}/reject`, { data: { note: "Browser test, not a real filing." } });
      expect(res.ok(), await res.text()).toBe(true);
      expect(((await res.json()) as TransferClaimView).status).toBe("REJECTED");
    }
  }
});
