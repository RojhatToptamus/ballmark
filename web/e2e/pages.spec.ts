import type { PublicConfig } from "@ballmark/sdk/api-types";
import { expect, type Page, test } from "@playwright/test";

// Every page renders on a phone (375 px): it shows its heading and nothing scrolls sideways. The other tests use the
// default desktop width.

const sidewaysScroll = (page: Page) => page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth") as Promise<number>;

/** The seven documentation pages (web/src/docs/nav.ts). */
const DOCS = ["/docs", "/docs/get-started", "/docs/trading", "/docs/liquidation", "/docs/transfer-fees", "/docs/protocol", "/docs/reference"];

test("every page renders at 375 px without sideways scroll", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const page = await context.newPage();
  const config = (await (await page.request.get("/api/config")).json()) as PublicConfig;
  for (const url of ["/", `/markets/${config.market.slug}`, "/portfolio", "/transfers", "/admin"]) {
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1 }).first(), url).toBeVisible();
    expect(await sidewaysScroll(page), `sideways scroll of ${url}`).toBeLessThanOrEqual(0);
  }
  await context.close();
});

// The documentation renders without the guardian: every /api request fails, and each page still shows its title and
// its diagrams, and the Reference page labels its addresses as saved values.
test("the documentation renders without the guardian API", async ({ browser }) => {
  test.setTimeout(60_000);
  const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
  await context.route("**/api/**", (route) => route.abort());
  const page = await context.newPage();
  for (const url of DOCS) {
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1 }), url).toBeVisible();
    expect(await sidewaysScroll(page), `sideways scroll of ${url}`).toBeLessThanOrEqual(0);
  }
  await expect(page.getByText(/Saved values from/)).toBeVisible();
  await page.goto("/docs/transfer-fees#walk");
  await expect(page.getByRole("img", { name: /The mark rises from 5.00 to 10.00/ })).toBeVisible();
  await context.close();
});
