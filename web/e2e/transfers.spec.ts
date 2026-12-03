import type { MarketState, PublicConfig, TransferClaimView } from "@ballmark/sdk/api-types";
import { expect, test } from "@playwright/test";
import { gotoMarket } from "./wallet";

// A transfer proposal from the form to a decision, with real requests to the guardian. The test proposes, starts the
// review, checks the market page during the review, opens the approval confirmation without approving, and rejects,
// so the mark does not move. The admin token comes from the ADMIN_TOKEN environment variable, never from code.

const token = process.env.ADMIN_TOKEN;

test("a proposal changes nothing until reviewed, and a review turns new positions off until it is rejected", async ({ page, request }) => {
  test.skip(!token, "set ADMIN_TOKEN to the guardian's admin token to run this test");
  test.setTimeout(120_000);
  const state = (await (await request.get("/api/state")).json()) as MarketState;
  test.skip(state.phase !== "OPEN" || state.activeClaimId !== null, "the market must be open with no transfer in progress");
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  let claimId: string | null = null;

  try {
    await page.goto("/transfers");
    await page.getByRole("button", { name: "Propose a transfer" }).click();
    const form = page.getByRole("dialog", { name: "Propose a transfer" });
    await form.getByRole("button", { name: "Submit proposal" }).click();
    await expect(form.getByText("Enter the fee.")).toBeVisible();

    await form.getByLabel("Fixed transfer fee in euros").fill("7,500,000");
    await expect(form.getByText(/^Target mark €7\.50m/)).toBeVisible();
    await form.getByLabel("Where the filing was published").fill("Test filing");
    await form.getByLabel("Your name or organization").fill("Browser test");
    await form.getByRole("radio", { name: "Upload a file" }).click();
    await form.getByLabel("Official document file").setInputFiles({ name: "filing.txt", mimeType: "text/plain", buffer: Buffer.from("Test filing: fixed fee EUR 7,500,000.\n") });
    await form.getByRole("button", { name: "Submit proposal" }).click();

    await expect(page).toHaveURL(/\/transfers\/[^/]+$/);
    claimId = decodeURIComponent(page.url().split("/").pop()!);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${config.market.player.name}, €7.50m`);
    await expect(page.getByText("This proposal has no effect on the market until an administrator reviews and approves it.")).toBeVisible();
    expect(((await (await request.get("/api/state")).json()) as MarketState).phase).toBe("OPEN");

    await page.goto("/admin");
    await page.getByRole("textbox", { name: "Admin token" }).fill(token!);
    await page.getByRole("button", { name: "Use token" }).click();
    const review = page.getByRole("article").filter({ has: page.getByRole("link", { name: `${config.market.player.name}, €7.50m` }) }).filter({ hasText: "Browser test" }).last();
    await review.getByRole("button", { name: "Start review" }).click();
    // Starting the review is confirmed, because it turns new positions off.
    const start = page.getByRole("dialog", { name: "Start the review?" });
    await expect(start).toContainText("turns new positions off on-chain");
    await start.getByRole("button", { name: "Start review" }).click();
    await expect(review.getByText("Under review")).toBeVisible({ timeout: 30_000 });

    await gotoMarket(page);
    const banner = page.getByRole("region", { name: "Transfer fixing" });
    await expect(banner).toContainText("Transfer under review", { timeout: 30_000 });
    await expect(banner).toContainText("New positions are off on-chain.");

    await page.goto("/admin");
    await review.getByRole("button", { name: "Approve" }).click();
    const confirm = page.getByRole("dialog", { name: "Approve this transfer?" });
    await expect(confirm).toContainText("Approval cannot be undone.");
    await expect(confirm).toContainText(/Oracle updates\d+ steps? of up to 3%/);
    const approve = confirm.getByRole("button", { name: "Approve and move the mark to €7.50m" });
    await expect(approve).toBeDisabled();
    await confirm.getByLabel(/I compared the official document/).check();
    await expect(approve).toBeEnabled();
    await confirm.getByRole("button", { name: "Cancel" }).click();

    await review.getByLabel("Note, recorded with the decision").fill("Browser test, not a real filing.");
    await review.getByRole("button", { name: "Reject" }).click();
    await page.getByRole("dialog", { name: "Reject this proposal?" }).getByRole("button", { name: "Reject" }).click();
    await expect(review).toHaveCount(0, { timeout: 30_000 });
    await page.goto(`/transfers/${encodeURIComponent(claimId)}`);
    await expect(page.getByText("Rejected").first()).toBeVisible();
    await expect(page.getByText("Browser test, not a real filing.")).toBeVisible();
  } finally {
    // Leave the market as it was if the test stopped half-way.
    if (claimId) {
      const claim = (await (await request.get(`/api/fixings/${encodeURIComponent(claimId)}`)).json()) as TransferClaimView;
      if (claim.status === "PROPOSED" || claim.status === "UNDER_REVIEW")
        await request.post(`/api/fixings/${encodeURIComponent(claimId)}/reject`, { headers: { "x-admin-token": token! }, data: { by: "browser test", note: "cleanup" } });
    }
  }
});
