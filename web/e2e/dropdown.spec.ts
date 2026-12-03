import { expect, test } from "@playwright/test";

// DESIGN.md 9, Dropdown: the markets sort works from the keyboard alone, as a menu on wide screens and as a bottom
// sheet on phones. Focus returns to the trigger, and the trigger names the new value.

test("the sort dropdown works from the keyboard", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 900, height: 900 } });
  const page = await context.newPage();
  await page.goto("/");
  const trigger = page.getByRole("button", { name: /^Sort by: / });
  await expect(trigger).toHaveAccessibleName("Sort by: Open interest");
  await trigger.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu", { name: "Sort by" });
  await expect(menu).toBeVisible();
  const first = menu.getByRole("menuitemradio", { name: "Open interest" });
  await expect(first).toHaveAttribute("aria-checked", "true");
  await expect(first).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitemradio", { name: "24h volume" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitemradio", { name: "24h change" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAccessibleName("Sort by: 24h change");
  // Escape closes without a change.
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAccessibleName("Sort by: 24h change");
  await context.close();
});

test("the sort dropdown opens as a sheet on phones and works from the keyboard", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const page = await context.newPage();
  await page.goto("/");
  const trigger = page.getByRole("button", { name: /^Sort by: / });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Sort by" });
  await expect(sheet).toBeVisible();
  const selected = sheet.getByRole("option", { name: "Open interest" });
  await expect(selected).toHaveAttribute("aria-selected", "true");
  await expect(selected).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(selected).not.toBeFocused();
  await page.keyboard.press("End");
  const last = sheet.getByRole("option").last();
  await expect(last).toBeFocused();
  const name = (await last.textContent()) ?? "";
  await page.keyboard.press("Enter");
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAccessibleName(`Sort by: ${name}`);
  await context.close();
});
