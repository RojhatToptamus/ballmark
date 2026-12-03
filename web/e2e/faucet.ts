import { expect, type Page } from "@playwright/test";

/**
 * Asks the test faucet for funds and waits for the grant. A refusal fails with the faucet's own message. One run of
 * the browser tests takes 9 grants from 127.0.0.1 (14 with the opening and fixing tests), more than the guardian's
 * default per-address limit of 5 per hour, so run the guardian with FAUCET_PER_IP_PER_HOUR=40 or more (web/README.md).
 */
export async function getTestFunds(page: Page) {
  await page.getByRole("button", { name: "Get test funds" }).click();
  const received = page.getByText(/^Received/);
  const refused = page.getByRole("alert");
  await expect(received.or(refused)).toBeVisible({ timeout: 30_000 });
  if (await refused.isVisible()) throw new Error(`The test faucet refused the grant: ${await refused.textContent()} See e2e/faucet.ts.`);
}
