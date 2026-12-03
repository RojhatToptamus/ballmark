// Steps shared by the browser tests that use a fresh test wallet with real transactions.
import { expect, type Locator, type Page } from "@playwright/test";
import { getTestFunds } from "./faucet";

const E6 = 1_000_000n;
export const text = (v: bigint) => `${v / E6}.${(v % E6).toString().padStart(6, "0")}`;

export const ticketOf = (page: Page) => page.getByRole("complementary", { name: "Trade" });

/** Waits for the transaction toast with this title to finish, and fails with its text if it did not confirm. */
export async function confirmed(page: Page, title: string | RegExp) {
  const toast = page.getByRole("region", { name: "Transactions" }).locator(":scope > div").filter({ hasText: title }).last();
  await expect(toast).toContainText(/Confirmed|Failed/, { timeout: 60_000 });
  expect(await toast.textContent()).toContain("Confirmed");
}

export async function acknowledgeRisks(page: Page) {
  await page.getByRole("button", { name: "I understand the risks" }).click();
}

/** Connect a fresh test wallet, fund it from the faucet, create its trading account and deposit. */
export async function onboard(page: Page, deposit: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
  await page.getByRole("button", { name: /Test wallet for this browser/ }).click();
  await expect(page.getByRole("button", { name: /^Wallet [1-9A-HJ-NP-Za-km-z]{32,44}$/ })).toBeVisible();
  await getTestFunds(page);

  const ticket = ticketOf(page);
  await ticket.getByRole("button", { name: "Create trading account" }).click();
  await confirmed(page, "Create trading account");
  await ticket.getByRole("button", { name: "Deposit test USDC" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount", { exact: true }).fill(deposit);
  await dialog.getByRole("button", { name: "Deposit test USDC" }).click();
  await confirmed(page, `Deposit ${Number(deposit).toLocaleString("en-US", { minimumFractionDigits: 2 })} USDC`);
}

export async function limitOrder(page: Page, side: "Long" | "Short", price: bigint, units: string, firstTrade: boolean) {
  const ticket = ticketOf(page);
  await ticket.getByRole("radio", { name: "Limit" }).click();
  await ticket.getByRole("radio", { name: side }).click();
  await ticket.getByLabel("Limit price").fill(text(price));
  await ticket.getByRole("radio", { name: "Units" }).click();
  await ticket.getByLabel("Amount", { exact: true }).fill(units);
  await ticket.getByRole("button", { name: `Place ${side.toLowerCase()} order` }).click();
  if (firstTrade) await acknowledgeRisks(page);
  await confirmed(page, `Place ${side.toLowerCase()} order`);
}

export const ordersTable = (page: Page): Locator => page.locator("table").filter({ hasText: "Type" });

export const walletButton = (page: Page) => page.getByRole("button", { name: /^Wallet [1-9A-HJ-NP-Za-km-z]{32,44}$/ });

/** The value cell of an account panel row, for example "Equity". */
export const accountValue = (page: Page, label: string) => page.locator("dt", { hasText: new RegExp(`^${label}$`) }).locator("xpath=following-sibling::dd[1]");
