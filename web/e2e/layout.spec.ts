import type { PublicConfig } from "@ballmark/sdk/api-types";
import { expect, type Page, test } from "@playwright/test";
import { onboard } from "./wallet";

// DESIGN.md 14: no layout shift and no sideways scroll. Every page loads at 1440 and 375 px; the largest session
// window of layout-shift entries in the first 2.5 seconds after the heading shows (CLS as web-vitals computes it) must stay under 0.02, and at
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
  for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shifts.push({ t: e.startTime, v: e.value, what: (e.sources || []).map((s) =>
    (s.node && s.node.nodeType === 1 ? s.node.tagName.toLowerCase() + "." + String(s.node.className).split(" ")[0] + " [" + (s.node.textContent || "").trim().slice(0, 30) + "]" : "text")
    + " y " + Math.round(s.previousRect.y) + "→" + Math.round(s.currentRect.y) + " x " + Math.round(s.previousRect.x) + "→" + Math.round(s.currentRect.x)).join("; ") });
}).observe({ type: "layout-shift", buffered: true });`;

const READ = `(() => {
  let max = 0, cur = 0, start = -1, last = -1;
  for (const e of window.__shifts) {
    if (start < 0 || e.t - last > 1000 || e.t - start > 5000) { cur = 0; start = e.t; }
    cur += e.v; last = e.t; max = Math.max(max, cur);
  }
  const doc = document.documentElement;
  const top = window.__shifts.slice().sort((a, b) => b.v - a.v)[0];
  return { cls: max, overflow: doc.scrollWidth - doc.clientWidth, moved: top ? top.v.toFixed(4) + " at " + Math.round(top.t) + " ms: " + top.what : "" };
})()`;

async function measure(page: Page, url: string): Promise<{ cls: number; overflow: number; moved: string }> {
  await page.addInitScript({ content: OBSERVE });
  await page.goto(url);
  // the page has rendered its data once its heading shows; later shifts would come from data that arrives late
  await page.locator("main h1").first().waitFor({ timeout: 20_000 }).catch(() => {});
  await page.waitForTimeout(1_500);
  return page.evaluate(READ);
}

const pages = async (page: Page) => {
  const config = (await (await page.request.get("/api/config")).json()) as PublicConfig;
  return ["/", `/markets/${config.market.id}`, "/portfolio", "/transfers", "/admin", ...DOCS];
};

/** The seven documentation pages (web/src/docs/nav.ts). */
const DOCS = ["/docs", "/docs/get-started", "/docs/trading", "/docs/liquidation", "/docs/transfer-fees", "/docs/protocol", "/docs/reference"];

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
    expect((await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")) as number, `sideways scroll of ${url}`).toBeLessThanOrEqual(0);
  }
  await expect(page.getByText(/Saved values from/)).toBeVisible();
  await page.goto("/docs/transfer-fees#walk");
  await expect(page.getByRole("img", { name: /The mark rises from 5.00 to 10.00/ })).toBeVisible();
  await context.close();
});

for (const width of [1440, 375]) {
  test(`no layout shift${width === 375 ? " and no sideways scroll" : ""} at ${width} px without a wallet`, async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({ viewport: { width, height: width < 768 ? 812 : 900 } });
    const page = await context.newPage();
    for (const url of await pages(page)) {
      const m = await measure(page, url);
      test.info().annotations.push({ type: "CLS", description: `${url} at ${width} px: ${m.cls.toFixed(4)}, overflow ${m.overflow} px` });
      expect(m.cls, `CLS of ${url} at ${width} px (largest shift ${m.moved})`).toBeLessThan(LIMIT);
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
      expect(m.cls, `CLS of ${url} at ${width} px with a wallet (largest shift ${m.moved})`).toBeLessThan(LIMIT);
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

// The market header and the markets index between phone and wide desktop: the player's name is never clipped and the
// header's parts never overlap. Measured in the page as text (no DOM types here): each check returns a list of faults.
const HEADER_FAULTS = `(() => {
  const faults = [];
  const h1 = document.querySelector("main h1");
  if (!h1) return ["no player name"];
  if (h1.scrollWidth > h1.clientWidth + 1) faults.push("name clipped: " + h1.clientWidth + " of " + h1.scrollWidth + " px");
  const header = h1.closest("main h1") && h1.parentElement.closest("[class*='header']");
  const parts = header ? [...header.children].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0) : [];
  const overlap = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) if (overlap(parts[i], parts[j])) faults.push("header parts " + i + " and " + j + " overlap");
  const avatar = header && header.querySelector("svg");
  const facts = header && header.querySelector("dl");
  if (avatar && facts && overlap(avatar.getBoundingClientRect(), facts.getBoundingClientRect())) faults.push("the figures overlap the avatar");
  // Inside the facts row: no figure is wider than its box, and no two facts (or a fact and the Details button) overlap.
  if (facts) {
    for (const dd of facts.querySelectorAll("dd")) if (dd.scrollWidth > dd.clientWidth + 1) faults.push("figure overflows its box: " + dd.textContent.trim() + " needs " + dd.scrollWidth + " of " + dd.clientWidth + " px");
    const row = facts.parentElement;
    const items = [...facts.children, ...[...row.children].filter((e) => e !== facts)].map((e) => ({ text: e.textContent.trim(), r: e.getBoundingClientRect() })).filter((e) => e.r.width > 0);
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) if (overlap(items[i].r, items[j].r)) faults.push("facts overlap: " + items[i].text + " / " + items[j].text);
  }
  return faults;
})()`;

const INDEX_FAULTS = (name: string) => `(() => {
  const link = [...document.querySelectorAll("main a")].find((a) => a.textContent.trim() === ${JSON.stringify(name)} && a.getBoundingClientRect().width > 0);
  if (!link) return ["no visible market name"];
  return link.scrollWidth > link.clientWidth + 1 ? ["name clipped: " + link.clientWidth + " of " + link.scrollWidth + " px"] : [];
})()`;

test("the player's name stays readable and the header's parts never overlap, from 375 to 1440 px", async ({ browser }) => {
  test.setTimeout(120_000);
  const page0 = await browser.newPage();
  const config = (await (await page0.request.get("/api/config")).json()) as PublicConfig;
  await page0.close();
  for (const width of [1440, 1366, 1280, 1180, 1024, 900, 768, 390, 375]) {
    const context = await browser.newContext({ viewport: { width, height: width < 768 ? 812 : 900 } });
    const page = await context.newPage();
    await page.goto(`/markets/${config.market.id}`);
    await expect(page.locator("main h1")).toHaveText(config.market.player.name);
    await expect(page.locator("main dl").first()).toBeVisible();
    expect(await page.evaluate(HEADER_FAULTS), `market header at ${width} px`).toEqual([]);
    await page.goto("/");
    await expect(page.getByRole("link", { name: config.market.player.name }).first()).toBeVisible();
    expect(await page.evaluate(INDEX_FAULTS(config.market.player.name)), `markets index at ${width} px`).toEqual([]);
    await context.close();
  }
});
