import type { MarketState, PublicConfig, TransferClaimView } from "@ballmark/sdk/api-types";
import { expect, type APIRequestContext, test } from "@playwright/test";
import { gotoMarket } from "./wallet";

// A transfer proposal from the form to UMA and back, with real requests to the guardian and real transactions on a
// local fork of Sepolia (`pnpm demo:localnet --uma`). The test proposes, submits the fee to UMA from the operator page,
// checks the claim page and the market page during the challenge period (the market stays open), disputes the
// assertion, lets the mock vote say false, and sees the claim rejected. A second proposal is dropped before it reaches
// UMA. The mark never moves. The admin token comes from ADMIN_TOKEN; the fork's control server from E2E_FORK_CONTROL.

const token = process.env.ADMIN_TOKEN;
const control = process.env.E2E_FORK_CONTROL;
const fork = async (request: APIRequestContext, path: string, data: unknown) => {
  const res = await request.post(`${control}${path}`, { data });
  expect(res.ok(), await res.text()).toBe(true);
};

test("a proposal changes nothing; on UMA the market stays open; a disputed fee that UMA's vote rejects never moves the mark", async ({ page, request }) => {
  test.skip(!token || !control, "set ADMIN_TOKEN and E2E_FORK_CONTROL (pnpm demo:localnet --uma) to run this test");
  test.setTimeout(180_000);
  const state = (await (await request.get("/api/state")).json()) as MarketState;
  test.skip(state.phase !== "OPEN" || state.activeClaimId !== null, "the market must be open with no transfer in progress");
  const config = (await (await request.get("/api/config")).json()) as PublicConfig;
  const mark = state.markPrice;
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
    await expect(page.getByText("It is not on UMA and has no effect on the market.")).toBeVisible();
    const steps = page.getByRole("list", { name: "Way of the fee from UMA to the mark" }).getByRole("listitem");
    await expect(steps).toHaveCount(5);
    await expect(steps.nth(0)).toContainText("Proposed with an official document");
    await expect(steps.nth(1)).toContainText("Next");

    // The operator submits it to UMA: the guardian asserts it and posts the bond.
    await page.goto("/admin");
    await page.getByRole("textbox", { name: "Admin token" }).fill(token!);
    await page.getByRole("button", { name: "Use token" }).click();
    const review = page.getByRole("article").filter({ has: page.getByRole("link", { name: `${config.market.player.name}, €7.50m` }) }).filter({ hasText: "Browser test" }).last();
    await review.getByRole("button", { name: "Submit to UMA" }).click();
    const confirm = page.getByRole("dialog", { name: "Submit this transfer fee to UMA?" });
    await expect(confirm).toContainText("Anyone can dispute it during the challenge period");
    await expect(confirm).toContainText(/Oracle updatesAbout \d+ steps? of up to 3%, after the challenge period/);
    const assert = confirm.getByRole("button", { name: "Assert €7.50m on UMA" });
    await expect(assert).toBeDisabled();
    await confirm.getByLabel(/I compared the official document/).check();
    await assert.click();
    await expect(confirm).toHaveCount(0, { timeout: 60_000 });
    await expect(review.getByText("On UMA", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(review).toContainText("Nothing to decide here.");

    // During the challenge period the claim page names its end, and the market trades as usual.
    await page.goto(`/transfers/${encodeURIComponent(claimId)}`);
    await expect(page.getByRole("heading", { name: "Challenge period on UMA" })).toBeVisible();
    await expect(page.getByText(/Anyone can dispute it until .+ \(\d+ h( \d+ min)? from now\)\. The market trades as usual\./)).toBeVisible();
    await expect(steps.nth(1)).toContainText("Now");
    await expect(page.getByRole("heading", { name: "Assertion on UMA" })).toBeVisible();
    await gotoMarket(page);
    const banner = page.getByRole("region", { name: "Transfer fixing" });
    await expect(banner).toContainText("Challenge period on UMA", { timeout: 30_000 });
    await expect(banner).toContainText("The market trades as usual.");
    await expect(banner).toContainText("resting orders near the current mark can be taken");
    expect(((await (await request.get("/api/state")).json()) as MarketState).phase).toBe("OPEN");

    // Somebody disputes it: the fee waits for UMA's vote.
    const claim = (await (await request.get(`/api/fixings/${encodeURIComponent(claimId)}`)).json()) as TransferClaimView;
    await fork(request, "/dispute", { assertionId: claim.uma!.assertionId });
    await expect(banner).toContainText("Disputed on UMA", { timeout: 60_000 });
    await expect(banner).toContainText("It waits for UMA's vote");

    // UMA's vote (a mock on the fork) says false: rejected, and the mark never moved because of it.
    await fork(request, "/vote", { truthful: false });
    await expect(banner).toHaveCount(0, { timeout: 60_000 });
    await page.goto(`/transfers/${encodeURIComponent(claimId)}`);
    await expect(page.getByText("UMA resolved the assertion as not true. The fee never reached the market.")).toBeVisible();
    await expect(steps.nth(2)).toContainText("Disputed, decided by UMA's vote");
    await expect(steps.nth(2)).toContainText("Stopped");
    const after = (await (await request.get("/api/state")).json()) as MarketState;
    expect(after.phase).toBe("OPEN");
    expect(BigInt(after.markPrice) - BigInt(mark)).toBeLessThan(BigInt(mark) / 100n); // only trades and premium move it

    // A second proposal is dropped before it reaches UMA.
    const second = await request.post("/api/fixings", {
      data: { player: config.market.player.name, feeEur: "6000000", source: "Test filing", proposer: "Browser test", documentBase64: Buffer.from("Test filing 2.\n").toString("base64"), documentContentType: "text/plain" },
    });
    const dropId = ((await second.json()) as TransferClaimView).id;
    await page.goto("/admin");
    const drop = page.getByRole("article").filter({ has: page.getByRole("link", { name: `${config.market.player.name}, €6.00m` }) }).last();
    await drop.getByLabel("Note, recorded with the decision").fill("Browser test, not a real filing.");
    await drop.getByRole("button", { name: "Drop" }).click();
    await page.getByRole("dialog", { name: "Drop this proposal?" }).getByRole("button", { name: "Drop" }).click();
    await expect(drop).toHaveCount(0, { timeout: 30_000 });
    await page.goto(`/transfers/${encodeURIComponent(dropId)}`);
    await expect(page.getByText("The operator dropped the proposal before submitting it to UMA.")).toBeVisible();
    await expect(page.getByText("Browser test, not a real filing.")).toBeVisible();
  } finally {
    // Leave the market as it was if the test stopped half-way: drop a proposal; a fee on UMA can only be disputed.
    if (claimId) {
      const claim = (await (await request.get(`/api/fixings/${encodeURIComponent(claimId)}`)).json()) as TransferClaimView;
      if (claim.status === "PROPOSED")
        await request.post(`/api/fixings/${encodeURIComponent(claimId)}/reject`, { headers: { "x-admin-token": token! }, data: { by: "browser test", note: "cleanup" } });
      else if (claim.status === "UNDER_REVIEW" && control && claim.uma && !claim.uma.disputed) {
        await request.post(`${control}/dispute`, { data: { assertionId: claim.uma.assertionId } });
        await request.post(`${control}/vote`, { data: { truthful: false } });
      }
    }
  }
});
