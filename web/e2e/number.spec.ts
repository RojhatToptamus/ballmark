import { expect, test } from "@playwright/test";

// DESIGN.md 9, Animated number: a live value changes without moving anything, and it reads as the formatted value.
// The value lives on the development page /dev/controls, which only the dev server serves: on a production build (CI
// runs the browser tests on one) the test skips; src/ui/rolling.test.ts covers the digit logic there. Updates come faster
// than the roll (100 ms apart against 300 ms), so the latest value must win. Every layout-shift entry counts, also the
// ones after input, because the updates are started from a script.

const SHIFTS = `window.__shifts = [];
new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__shifts.push(e.value); })
  .observe({ type: "layout-shift", buffered: true });`;

test("a rolling number keeps its size and reads as the formatted value", async ({ page }) => {
  await page.addInitScript({ content: SHIFTS });
  await page.goto("/dev/controls");
  const demo = page.getByTestId("number-demo");
  await demo.or(page.getByRole("heading", { level: 1 })).first().waitFor();
  test.skip((await demo.count()) === 0, "/dev/controls exists on the dev server only");
  const number = demo.getByTestId("number");
  const root = number.locator(":scope > span");
  const spoken = root.locator(".visually-hidden");
  const digits = root.locator("[aria-hidden=true]").first();
  // The visible characters are generated content; their data attributes are what is drawn.
  const drawn = () => digits.evaluate((el) => [...el.children].map((c) => c.getAttribute("data-c") ?? c.querySelector("[data-bottom]")?.getAttribute("data-bottom") ?? "").join(""));
  const after = demo.getByTestId("after");
  await expect(spoken).toHaveText("$23.95m");
  await page.waitForTimeout(500);
  await page.evaluate("window.__shifts = []");
  const box0 = await number.boundingBox();
  const after0 = await after.boundingBox();

  for (const [step, dir] of [["rise", "up"], ["rise", "up"], ["fall", "down"], ["rise", "up"], ["fall", "down"]] as const) {
    await page.evaluate(`document.querySelector('[data-testid="${step}"]').click()`);
    await page.waitForTimeout(100);
    // During the roll: the text read is the new formatted value, one digit rolls in the direction, nothing moves.
    const now = (await demo.getAttribute("data-text")) ?? "";
    await expect(spoken).toHaveText(now);
    await expect(root, "the element's text is the value once").toHaveText(now);
    await expect(root).toHaveAttribute("data-dir", dir);
    expect(await root.locator("[data-dir]").count(), "rolling digits").toBe(1);
    expect(await number.boundingBox()).toEqual(box0);
    expect(await after.boundingBox()).toEqual(after0);
  }

  // After the hold: no roll left, and the visible digits equal the formatted value.
  await expect(root).not.toHaveAttribute("data-dir", /.+/, { timeout: 3_000 });
  const text = (await demo.getAttribute("data-text")) ?? "";
  expect(text).toBe("$23.96m");
  await expect(spoken).toHaveText(text);
  await expect(root).toHaveText(text);
  expect(await drawn(), "the drawn digits").toBe(text);
  expect(await number.boundingBox()).toEqual(box0);
  const shifts = (await page.evaluate("window.__shifts")) as number[];
  expect(shifts.reduce((a, b) => a + b, 0), "layout shift during the updates").toBe(0);
});
