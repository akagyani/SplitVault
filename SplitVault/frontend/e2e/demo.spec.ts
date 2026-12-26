import { expect, test, type Page } from "@playwright/test";

const balance = (page: Page) => page.getByRole("banner").getByRole("status");
const activePanel = (page: Page) => page.getByRole("tabpanel");

async function enterDemo(page: Page) {
  await page.goto("/");
  // Fail closed if somebody accidentally configured live mode.
  await page.getByRole("button", { name: "Try the interactive demo" }).click();
  await expect(balance(page)).toHaveText("$0.00 USDC");
}

async function fundWallet(page: Page) {
  await enterDemo(page);
  await page.getByRole("banner").getByRole("button", { name: "Get $100 Demo Funds" }).click();
  await expect(balance(page)).toHaveText("$100.00 USDC");
}

async function createPool(page: Page, title: string, splits: string) {
  await activePanel(page).getByRole("button", { name: "Create split pool", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create split pool" });
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await dialog.getByRole("button", { name: "Use Demo Vendor" }).click();
  await dialog.getByLabel("Target amount").fill("20");
  await dialog.getByRole("textbox", { name: "Number of splits", exact: true }).fill(splits);
  await dialog.getByRole("button", { name: "Create pool", exact: true }).click();
  await expect(dialog).toBeHidden();
  const card = activePanel(page).getByRole("article").filter({ hasText: title });
  await expect(card).toBeVisible();
  return card;
}

test.beforeEach(async ({ page, baseURL }) => {
  // Keep browser traffic on the isolated local server, not real wallets/RPCs.
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === baseURL ? route.continue() : route.abort();
  });
});

test("demo onboarding, faucet, refresh, receipt and sign-out", async ({ page }) => {
  await fundWallet(page);
  const header = page.getByRole("banner");
  await expect(header.getByRole("button", { name: /Next top-up in/ })).toBeDisabled();
  await header.getByRole("button", { name: "Refresh wallet balance" }).click();
  await expect(balance(page)).toHaveText("$100.00 USDC");

  await page.getByRole("button", { name: /^Receipts/ }).click();
  const drawer = page.getByRole("dialog", { name: "Receipts", exact: true });
  await drawer.getByRole("button", { name: /Demo funds/ }).click();
  const receipt = page.getByRole("dialog", { name: "Receipt", exact: true });
  await expect(receipt.getByText("Local demo (off-chain)", { exact: true })).toBeVisible();
  await expect(receipt.getByRole("button", { name: /Verify on BaseScan/ })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(receipt).toBeHidden();
  // Opening a saved receipt closes the drawer; closing the receipt returns to the dashboard.
  await expect(drawer).toBeHidden();
  await page.getByRole("button", { name: /^Receipts/ }).click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();

  await header.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Try the interactive demo" })).toBeVisible();
  await expect(header.getByRole("status")).toHaveCount(0);
});

test("group escrow contribution, cancellation and exact refund", async ({ page }) => {
  await fundWallet(page);
  const card = await createPool(page, "E2E shared dinner", "4");
  await card.getByRole("button", { name: "Pay My Share" }).click();
  const dialog = page.getByRole("dialog", { name: "Pay your share" });
  await dialog.getByRole("button", { name: "Pay $5.00", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(balance(page)).toHaveText("$95.00 USDC");
  await expect(card.getByText("1 of 4 paid")).toBeVisible();

  await card.getByRole("button", { name: "Cancel Pool" }).click();
  await expect(card.getByText("Cancelled", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Claim Refund" }).click();
  await expect(balance(page)).toHaveText("$100.00 USDC");
  await expect(card.getByRole("button", { name: "Claim Refund" })).toHaveCount(0);
});

test("fully funded pool settles and cannot be cancelled", async ({ page }) => {
  await fundWallet(page);
  const card = await createPool(page, "E2E solo settlement", "1");
  await card.getByRole("button", { name: "Pay My Share" }).click();
  const dialog = page.getByRole("dialog", { name: "Pay your share" });
  await dialog.getByRole("button", { name: "Pay $20.00", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(balance(page)).toHaveText("$80.00 USDC");
  await expect(card.getByText("Fully funded", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "Cancel Pool" })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Claim Refund" })).toHaveCount(0);
});

test("reversible payment validates inputs, escrows funds and undoes exactly", async ({ page }) => {
  await fundWallet(page);
  await page.getByRole("tab", { name: "Reversible send" }).click();
  const panel = activePanel(page);
  await panel.getByRole("button", { name: "Send money", exact: true }).click();
  await expect(panel.getByLabel("Recipient address")).toHaveAttribute("aria-invalid", "true");
  await expect(panel.getByLabel("Amount", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(balance(page)).toHaveText("$100.00 USDC");

  await panel.getByRole("button", { name: "Demo Friend" }).click();
  await panel.getByLabel("Amount", { exact: true }).fill("10");
  await panel.getByLabel("Note (optional)").fill("E2E reversible payment");
  await panel.getByRole("button", { name: "Send $10.00", exact: true }).click();
  await expect(balance(page)).toHaveText("$90.00 USDC");
  const row = panel.getByRole("listitem").filter({ hasText: "E2E reversible payment" });
  await expect(row.getByText("Undo window open", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Undo & Reclaim Funds" }).click();
  await expect(row.getByText("Undone", { exact: true })).toBeVisible();
  await expect(balance(page)).toHaveText("$100.00 USDC");
});

test("recurring charge respects period and revocation in the local demo", async ({ page }) => {
  let liveMerchantRequests = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/demo-merchant/charge") liveMerchantRequests++;
  });
  await fundWallet(page);
  await page.getByRole("tab", { name: "Recurring payments" }).click();
  const panel = activePanel(page);
  await panel.getByLabel("Subscription or club name").fill("E2E membership");
  await panel.getByRole("button", { name: "Use Demo Merchant" }).click();
  await panel.getByLabel("Max cap per period").fill("15");
  await panel.getByRole("button", { name: "Create subscription" }).click();
  const card = panel.getByRole("article").filter({ hasText: "E2E membership" });
  await expect(card.getByText("Active", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Simulate Merchant Charge" }).click();
  await expect(balance(page)).toHaveText("$85.00 USDC");
  await expect(card.getByRole("button", { name: /Next charge in/ })).toBeDisabled();
  await card.getByRole("button", { name: "Kill Switch (Revoke)" }).click();
  await expect(card.getByText("Revoked", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: /Simulate Merchant Charge|Next charge in/ })).toHaveCount(0);
  expect(liveMerchantRequests).toBe(0);
});

test("mobile layout, keyboard tabs and modal focus restoration", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await enterDemo(page);
  const pools = page.getByRole("tab", { name: "Pools", exact: true });
  const send = page.getByRole("tab", { name: "Send", exact: true });
  await pools.focus();
  await page.keyboard.press("ArrowRight");
  await expect(send).toBeFocused();
  await expect(send).toHaveAttribute("aria-selected", "true");
  await expect(activePanel(page).getByRole("heading", { name: "Mistake-proof send" })).toBeVisible();
  await page.keyboard.press("Home");
  await expect(pools).toBeFocused();
  await expect(pools).toHaveAttribute("aria-selected", "true");

  const opener = activePanel(page).getByRole("button", { name: "Create split pool", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Create split pool" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Title", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
});

test("capture reviewed local-demo screenshots", async ({ page }, testInfo) => {
  test.skip(process.env.SPLITVAULT_CAPTURE_DEMO !== "1", "Opt-in sanitized evidence capture.");
  test.setTimeout(120_000);
  const clearNotifications = async () => {
    const dismiss = page.getByRole("button", { name: "Dismiss notification" });
    // Notifications are ephemeral; avoid overlaying controls in evidence captures.
    for (let remaining = 8; remaining > 0 && await dismiss.count() > 0; remaining--) {
      await dismiss.first().click({ timeout: 2000 }).catch(() => undefined);
    }
    await expect(dismiss).toHaveCount(0, { timeout: 15000 });
  };
  const top = async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  };
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Try the interactive demo" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("landing-desktop.png"), fullPage: true, animations: "disabled" });

  await fundWallet(page);
  await clearNotifications();
  const card = await createPool(page, "Shared dinner demo", "4");
  await clearNotifications();
  await card.getByRole("button", { name: "Pay My Share" }).click();
  await page.getByRole("dialog", { name: "Pay your share" }).getByRole("button", { name: "Pay $5.00", exact: true }).click();
  await expect(card.getByText("1 of 4 paid")).toBeVisible();
  await expect(balance(page)).toHaveText("$95.00 USDC");
  await clearNotifications();
  await top();
  await page.screenshot({ path: testInfo.outputPath("group-pool-desktop.png"), fullPage: true, animations: "disabled" });

  await page.getByRole("tab", { name: "Reversible send" }).click();
  const panel = activePanel(page);
  await panel.getByRole("button", { name: "Demo Friend" }).click();
  await panel.getByLabel("Amount", { exact: true }).fill("10");
  await panel.getByLabel("Note (optional)").fill("Undo demo");
  await panel.getByRole("button", { name: "Send $10.00", exact: true }).click();
  const row = panel.getByRole("listitem").filter({ hasText: "Undo demo" });
  await clearNotifications();
  await row.getByRole("button", { name: "Undo & Reclaim Funds" }).click();
  await expect(row.getByText("Undone", { exact: true })).toBeVisible();
  await clearNotifications();
  await page.setViewportSize({ width: 375, height: 812 });
  await top();
  await page.screenshot({ path: testInfo.outputPath("undo-mobile.png"), fullPage: true, animations: "disabled" });
});
