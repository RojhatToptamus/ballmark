import type { PublicConfig } from "@ballmark/sdk/api-types";
import { expect, type Page, test } from "@playwright/test";
import { onboard } from "./wallet";

// DESIGN.md 14: no layout shift and no sideways scroll. Every page loads at 1440 and 375 px; the largest session
// window of layout-shift entries in the first 5 seconds (CLS as web-vitals computes it) must stay under 0.02, and at
// 375 px nothing may scroll sideways. The values are recorded in the test results.

const LIMIT = 0.02;

// Runs in the page; kept as text because the browser tests are type-checked without DOM types. Headless Chrome draws
// overlay scrollbars that take no space; styling the scrollbar makes it a classic 15 px one, as a mouse user sees it, so
// a scrollbar that appears or disappears would show up as a shift.
const CLASSIC_SCROLLBARS = `(() => {
  const style = document.createElement("style");
  style.textContent = "::-webkit-scrollbar{width:15px;height:15px}::-webkit-scrollbar-thumb{background:rgba(128,128,128,.5)}";
  const add = () => document.head ? document.head.append(style) : requestAnimationFrame(add);
  add();
})();`;

const OBSERVE = `${CLASSIC_SCROLLBARS}
window.__shifts = [];
new PerformanceObserver((list) => {
  for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shifts.push({ t: e.startTime, v: e.value });
}).observe({ type: "layout-shift", buffered: true });`;

const READ = `(() => {
  let max = 0, cur = 0, start = -1, last = -1;
  for (const e of window.__shifts) {
    if (start < 0 || e.t - last > 1000 || e.t - start > 5000) { cur = 0; start = e.t; }
    cur += e.v; last = e.t; max = Math.max(max, cur);
  }
  const doc = document.documentElement;
  return { cls: max, overflow: doc.scrollWidth - doc.clientWidth };
})()`;

async function measure(page: Page, url: string): Promise<{ cls: number; overflow: number }> {
  await page.addInitScript({ content: OBSERVE });
  await page.goto(url);
  await page.waitForTimeout(5_000);
  return page.evaluate(READ);
}

const pages = async (page: Page) => {
  const config = (await (await page.request.get("/api/config")).json()) as PublicConfig;
  return ["/", `/markets/${config.market.id}`, "/portfolio", "/transfers", "/admin"];
};

for (const width of [1440, 375]) {
  test(`no layout shift${width === 375 ? " and no sideways scroll" : ""} at ${width} px without a wallet`, async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({ viewport: { width, height: width < 768 ? 812 : 900 } });
    const page = await context.newPage();
    for (const url of await pages(page)) {
      const m = await measure(page, url);
      test.info().annotations.push({ type: "CLS", description: `${url} at ${width} px: ${m.cls.toFixed(4)}, overflow ${m.overflow} px` });
      expect(m.cls, `CLS of ${url} at ${width} px`).toBeLessThan(LIMIT);
      if (width === 375) expect(m.overflow, `sideways scroll of ${url} at 375 px`).toBeLessThanOrEqual(0);
    }
    await context.close();
  });
}

test("no layout shift and no sideways scroll with a funded wallet", async ({ browser }) => {
  test.setTimeout(180_000);
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await desktop.newPage();
  await onboard(page, "500");
  const storage = await desktop.storageState();
  for (const width of [1440, 375]) {
    const context = await browser.newContext({ viewport: { width, height: width < 768 ? 812 : 900 }, storageState: storage });
    const p = await context.newPage();
    for (const url of await pages(p)) {
      const m = await measure(p, url);
      test.info().annotations.push({ type: "CLS", description: `wallet, ${url} at ${width} px: ${m.cls.toFixed(4)}, overflow ${m.overflow} px` });
      expect(m.cls, `CLS of ${url} at ${width} px with a wallet`).toBeLessThan(LIMIT);
      if (width === 375) expect(m.overflow, `sideways scroll of ${url} at 375 px with a wallet`).toBeLessThanOrEqual(0);
    }
    await context.close();
  }
  await desktop.close();
});

test("opening and closing a dialog moves nothing on the page", async ({ page }) => {
  await page.addInitScript({ content: CLASSIC_SCROLLBARS });
  const config = (await (await page.request.get("/api/config")).json()) as PublicConfig;
  for (const url of ["/", `/markets/${config.market.id}`, "/portfolio"]) {
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const edges = () =>
      page.evaluate(`(() => {
        const r = (e) => e ? [Math.round(e.getBoundingClientRect().left), Math.round(e.getBoundingClientRect().right)] : null;
        return JSON.stringify([r(document.querySelector("header button:last-of-type")), r(document.querySelector("main h1"))]);
      })()`);
    const before = await edges();
    await page.getByRole("contentinfo").getByRole("button", { name: "Risk disclosure" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await edges(), `${url} with a dialog open`).toBe(before);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await edges(), `${url} after the dialog closed`).toBe(before);
  }
});

test("the skip link is the first stop and moves focus to the page", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("#content")).toBeFocused();
});
