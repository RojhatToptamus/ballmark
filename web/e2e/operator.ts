import { expect, type APIRequestContext, type Page } from "@playwright/test";

// The operator's test account on localnet and in CI: ADMIN_USER and ADMIN_PASSWORD, the same variables the guardian
// of `pnpm demo:localnet` reads. The tests that need it skip without them; no password is written in the code.
export const operator = process.env.ADMIN_USER && process.env.ADMIN_PASSWORD ? { username: process.env.ADMIN_USER, password: process.env.ADMIN_PASSWORD } : null;

/** Opens /admin and signs in with the test account. */
export async function signIn(page: Page) {
  await page.goto("/admin");
  await page.getByLabel("Username").fill(operator!.username);
  await page.getByLabel("Password").fill(operator!.password);
  // The navbar has its own "Sign in" for the trader's account; the operator's is the form's button.
  await page.locator("form").getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
}

/** Signs `request` in, so that it carries the session cookie on operator requests. */
export async function signInRequest(request: APIRequestContext) {
  const res = await request.post("/api/auth/login", { data: operator });
  expect(res.ok(), await res.text()).toBe(true);
}
