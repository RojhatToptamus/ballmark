import type { PublicConfig } from "@ballmark/sdk/api-types";
import { expect, type Page, test } from "@playwright/test";
import { getTestFunds } from "./faucet";
import { gotoMarket } from "./wallet";

// Signing with the test wallet: the "Ask before signing" prompt, a declined signature, and an RPC node that refuses
// a request before anything is sent. Each test uses a fresh test wallet funded from the faucet, so it does not depend
// on what earlier runs left in the market.

const ticketOf = (page: Page) => page.getByRole("complementary", { name: "Trade" });
const toastOf = (page: Page, title: string) => page.getByRole("region", { name: "Notifications" }).locator(":scope > div").filter({ hasText: title }).last();

async function connectFunded(page: Page) {
  await gotoMarket(page);
  await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
  await page.getByRole("button", { name: /Test wallet for this browser/ }).click();
  await getTestFunds(page);
  await expect(ticketOf(page).getByRole("button", { name: "Create trading account" })).toBeEnabled({ timeout: 30_000 });
}

const walletMenu = (page: Page) => page.getByRole("button", { name: /^Wallet [1-9A-HJ-NP-Za-km-z]{32,44}$/ });

/** The setup step the account panel marks as next (market/SetupSteps.tsx). */
const nextStep = (page: Page) => page.getByRole("list", { name: "Steps before your first trade" }).locator('[aria-current="step"]');

test("with Ask before signing on, a declined signature sends nothing and an approved one is sent", async ({ page }) => {
  test.setTimeout(120_000);
  await connectFunded(page);

  await walletMenu(page).click();
  const ask = page.getByRole("menuitemcheckbox", { name: "Ask before signing" });
  await expect(ask).toHaveAttribute("aria-checked", "false");
  await ask.click();
  await expect(ask).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  const create = ticketOf(page).getByRole("button", { name: "Create trading account" });
  await create.click();
  // The prompt leads with the action it decoded from the transaction.
  const prompt = page.getByRole("dialog", { name: "Create your trading account" });
  await expect(prompt).toBeVisible({ timeout: 30_000 });
  await expect(prompt).toContainText(/Rent[\d.]+ SOL from this wallet/);
  await expect(prompt).toContainText("Fee payerThis wallet");
  await expect(prompt).toContainText(/Network fee[\d.]+ SOL/);
  await expect(prompt).toContainText("Ballmark core");
  await expect(prompt.getByRole("button", { name: "Decline" })).toBeFocused();
  await prompt.getByRole("button", { name: "Decline" }).click();
  await expect(toastOf(page, "Create trading account")).toContainText("The wallet did not sign the transaction. Nothing was sent.");
  await expect(nextStep(page)).toContainText("Create a trading account");

  // The choice is kept in this browser.
  await page.reload();
  await walletMenu(page).click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Ask before signing" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  await expect(create).toBeEnabled({ timeout: 30_000 });
  await create.click();
  await prompt.getByRole("button", { name: "Sign account creation" }).click({ timeout: 30_000 });
  await expect(toastOf(page, "Create trading account")).toContainText("Confirmed", { timeout: 60_000 });
});

/** The RPC node answers every request except `method`, which it refuses with a JSON-RPC error. */
async function refuse(page: Page, rpcUrl: string, method: string) {
  const rpc = new URL(rpcUrl).origin;
  await page.route((url) => url.origin === rpc, async (route) => {
    const req = route.request();
    const body = req.method() === "POST" ? (req.postDataJSON() as { id?: unknown; method?: string } | null) : null;
    if (body?.method !== method) return route.continue();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32005, message: "Node is unhealthy" } }),
    });
  });
}

for (const [method, message] of [
  ["getLatestBlockhash", "The network could not be reached. Nothing was sent."],
  ["sendTransaction", "The network did not accept the transaction. Nothing was sent."],
] as const) {
  test(`when the RPC node refuses ${method}, the app says nothing was sent`, async ({ page }) => {
    test.setTimeout(120_000);
    const config = (await (await page.request.get("/api/config")).json()) as PublicConfig;
    await connectFunded(page);
    await refuse(page, config.rpcUrl, method);
    await ticketOf(page).getByRole("button", { name: "Create trading account" }).click();
    await expect(toastOf(page, "Create trading account")).toContainText(message, { timeout: 30_000 });
    await expect(nextStep(page)).toContainText("Create a trading account");
  });
}
