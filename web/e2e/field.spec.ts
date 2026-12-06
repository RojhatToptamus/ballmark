import { expect, type Locator, type Page, test } from "@playwright/test";
import { gotoMarket, onboard, ticketOf } from "./wallet";

// The ticket's amount field (DESIGN.md 8.1): no ring, outline or shadow on focus, by pointer, after typing or by
// keyboard; focus is a lighter fill. Only digits and one decimal point get in. Too large an amount is one red edge and
// a message under the field. Both themes.

/** The browser's getComputedStyle, typed for this Node-typed file; the callbacks below run in the page. */
type Win = { getComputedStyle(el: unknown): Record<string, string> };
/** The browser's clipboard event types, for the paste below. */
type Paste = { DataTransfer: new () => { setData(type: string, value: string): void }; ClipboardEvent: new (type: string, init: object) => never };

const styles = (el: Locator) =>
  el.evaluate((n) => {
    const c = (globalThis as unknown as Win).getComputedStyle(n);
    return { outlineStyle: c.outlineStyle, outlineWidth: c.outlineWidth, outlineColor: c.outlineColor, boxShadow: c.boxShadow, background: c.backgroundColor, border: c.borderTopColor };
  });

/** True when every color in a computed value has zero alpha ("transparent" computes to rgba(0, 0, 0, 0)). */
const transparentOnly = (value: string) => {
  const colors = value.match(/(?:rgba?|oklch|oklab|color)\([^)]*\)/g) ?? [];
  return colors.length > 0 && colors.every((c) => /(?:,\s*|\/\s*)0(?:\.0+)?\)$/.test(c));
};

async function expectNoRing(el: Locator, what: string) {
  const c = await styles(el);
  expect(c.outlineStyle === "none" || c.outlineWidth === "0px" || transparentOnly(c.outlineColor), `${what}: outline ${c.outlineStyle} ${c.outlineWidth} ${c.outlineColor}`).toBe(true);
  expect(c.boxShadow === "none" || transparentOnly(c.boxShadow), `${what}: box-shadow ${c.boxShadow}`).toBe(true);
}

const amountField = (page: Page) => ticketOf(page).getByRole("textbox", { name: "Amount", exact: true });

for (const scheme of ["light", "dark"] as const) {
  test(`${scheme} theme: the amount field shows no ring on focus and takes only digits and one decimal point`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await gotoMarket(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
    const field = amountField(page);
    const wrap = field.locator("xpath=..");
    const rest = (await styles(wrap)).background;

    await field.click();
    await expect(field).toBeFocused();
    await expectNoRing(field, "field after a click");
    await expectNoRing(wrap, "wrapper after a click");
    expect((await styles(wrap)).background, "focus changes the fill").not.toBe(rest);

    await page.keyboard.type("jkkk");
    await expect(field).toHaveValue("");
    // Typing is keyboard input, which turns keyboard focus rings on. The field still has none.
    await expectNoRing(field, "field after typing");
    await expectNoRing(wrap, "wrapper after typing");

    await page.keyboard.type("12.5.,e-3");
    await expect(field).toHaveValue("12.53");

    // Keyboard focus: the unit switch is a control and keeps its ring; back on the field there is none.
    await page.keyboard.press("Tab");
    const unit = ticketOf(page).getByRole("radio", { name: "USDC" });
    await expect(unit).toBeFocused();
    expect((await styles(unit)).outlineStyle, "a control keeps its keyboard ring").not.toBe("none");
    await page.keyboard.press("Shift+Tab");
    await expect(field).toBeFocused();
    await expectNoRing(field, "field after keyboard focus");
    await expectNoRing(wrap, "wrapper after keyboard focus");

    // Pasted text is cleaned: letters, spaces and the currency sign go, the thousands comma goes.
    await field.fill("");
    await field.evaluate((el) => {
      const g = globalThis as unknown as Paste;
      const data = new g.DataTransfer();
      data.setData("text/plain", "$1,234.50 USDC");
      el.dispatchEvent(new g.ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(field).toHaveValue("1234.50");
  });
}

test("an amount above the balance shows the error at once, as one red edge and no ring, in both themes", async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ colorScheme: "light" });
  await onboard(page, "100");
  const ticket = ticketOf(page);
  const field = amountField(page);
  const wrap = field.locator("xpath=..");
  // The line under the field (the first description); the button's live region repeats it for screen readers only.
  const message = page.locator(`[id="${(await field.getAttribute("aria-describedby"))!.split(" ")[0]}"]`);

  // The share buttons are ordinary secondary buttons: the same fill and text color as the Deposit button.
  const max = ticket.getByRole("button", { name: "Max", exact: true });
  await expect(max).toBeEnabled();
  const deposit = await styles(page.getByRole("button", { name: "Deposit", exact: true }));
  // Both buttons may have just become enabled: their fill changes over 120 ms, so the color is read once it settled.
  await expect.poll(async () => (await styles(max)).background).toBe(deposit.background);
  expect(await max.evaluate((n) => (globalThis as unknown as Win).getComputedStyle(n).color)).toBe(await page.getByRole("button", { name: "Deposit", exact: true }).evaluate((n) => (globalThis as unknown as Win).getComputedStyle(n).color));

  for (const scheme of ["light", "dark"] as const) {
    if (scheme === "dark") await page.getByRole("button", { name: "Switch to dark theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
    await field.click();
    await field.press("ControlOrMeta+a");
    await page.keyboard.type("22222222");
    await expect(field).toHaveValue("22222222");
    // No debounce and no simulation: the message is there as soon as the digits are.
    await expect(message).toHaveText("More than your balance", { timeout: 1_000 });
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expectNoRing(field, `${scheme}: invalid field`);
    await expectNoRing(wrap, `${scheme}: invalid wrapper`);
    // The edge has the message's color (both are --negative), and it is the only border.
    expect((await styles(wrap)).border).toBe(await message.evaluate((n) => (globalThis as unknown as Win).getComputedStyle(n).color));
    await expect(ticket.getByRole("button", { name: "Long", exact: true })).toBeDisabled();

    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await expect(field).toHaveValue("22");
    await expect(message).not.toHaveText("More than your balance");
    await expect(field).toHaveAttribute("aria-invalid", "false");
  }
});
