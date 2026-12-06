import { expect, type Page, test } from "@playwright/test";
import { gotoMarket } from "./wallet";

// Hovering the chart changes the readout's values only (DESIGN.md 1, principle 5: nothing moves unless the data
// changes). The player header, the mark block (price, its label, the change and the time) and the chart keep their
// positions within 1 px while the pointer moves over the chart and its markers, at a wide and a laptop width.

/** The boxes that must not move, measured in the page. */
const BOXES = `(() => {
  const chart = document.querySelector('section[aria-label="Price chart"]');
  const price = document.querySelector('[data-testid="mark"]');
  const readout = price && price.parentElement && price.parentElement.parentElement;
  const meta = readout && readout.lastElementChild;
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
  return {
    scroll: { x: window.scrollX, y: window.scrollY, w: 0, h: 0 },
    name: box(document.querySelector("main h1")),
    price: box(price),
    label: box(price && price.nextElementSibling),
    change: box(meta && meta.firstElementChild),
    time: box(meta && meta.querySelector("time")),
    card: box(chart),
    canvas: box(chart && chart.querySelector("canvas")),
  };
})()`;

type Box = { x: number; y: number; w: number; h: number } | null;

async function expectStill(page: Page, before: Record<string, Box>, where: string) {
  const now = (await page.evaluate(BOXES)) as Record<string, Box>;
  for (const [name, b] of Object.entries(before)) {
    const n = now[name];
    expect(n === null, `${name} exists ${where}`).toBe(b === null);
    if (!b || !n) continue;
    // The change and the time may change width with their text; their start must not move.
    const sized = name !== "change" && name !== "time";
    for (const k of sized ? (["x", "y", "w", "h"] as const) : (["x", "y"] as const))
      expect(Math.abs(n[k] - b[k]), `${name}.${k} ${where}: ${b[k].toFixed(1)} -> ${n[k].toFixed(1)}`).toBeLessThanOrEqual(1);
  }
}

for (const width of [1440, 1280]) {
  test(`hovering the chart moves nothing but the readout's values at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await gotoMarket(page);
    const chart = page.getByRole("region", { name: "Price chart" });
    const canvas = chart.locator("canvas").first();
    const drawn = await canvas.waitFor({ timeout: 30_000 }).then(() => true, () => false);
    test.skip(!drawn, "the market has no chart yet (before the opening)");
    await expect(page.getByTestId("mark")).toBeVisible();
    // Let the live values settle, then measure at rest.
    await page.waitForTimeout(1_000);
    const before = (await page.evaluate(BOXES)) as Record<string, Box>;
    const bb = (await canvas.boundingBox())!;
    for (const fx of [0.05, 0.3, 0.55, 0.8, 0.98]) {
      await page.mouse.move(bb.x + bb.width * fx, bb.y + bb.height / 2);
      await page.waitForTimeout(150);
      await expectStill(page, before, `with the pointer at ${Math.round(fx * 100)}% of the chart`);
    }
    // The chart's small buttons: its event markers and the mark's info button.
    for (const marker of await chart.locator("button").all()) {
      const box = await marker.boundingBox();
      if (!box || box.width > 24) continue;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(400);
      await expectStill(page, before, "on a chart marker");
    }
    await page.mouse.move(2, 2);
    await page.waitForTimeout(150);
    await expectStill(page, before, "after the pointer left");
  });
}
