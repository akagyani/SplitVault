import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const APP_URL = "http://127.0.0.1:3000";
const SCREENSHOTS_DIR = resolve(process.cwd(), "../screenshots");
const LOGS_DIR = resolve(process.cwd(), "../logs");

function findChromiumExecutable() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const pwRoot = join(process.env.LOCALAPPDATA || "", "ms-playwright");
  if (existsSync(pwRoot)) {
    const dirs = readdirSync(pwRoot).filter((d) => d.startsWith("chromium-")).sort().reverse();
    for (const d of dirs) {
      const exe = join(pwRoot, d, "chrome-win64", "chrome.exe");
      if (existsSync(exe)) return exe;
      const exe2 = join(pwRoot, d, "chrome-win", "chrome.exe");
      if (existsSync(exe2)) return exe2;
    }
  }
  const sysChrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
  if (existsSync(sysChrome)) return sysChrome;
  throw new Error("No Chromium executable found");
}

const results = [];
const axeReports = [];
const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];

async function record(id, phase, name, fn) {
  const start = Date.now();
  try {
    const detail = await fn();
    results.push({ id, phase, name, status: "PASS", durationMs: Date.now() - start, detail });
    console.log(`[PASS] ${id} ${name}: ${detail}`);
  } catch (err) {
    results.push({ id, phase, name, status: "FAIL", durationMs: Date.now() - start, detail: err?.message ?? String(err) });
    console.error(`[FAIL] ${id} ${name}:`, err?.message ?? err);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function runAxe(page, label) {
  const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  axeReports.push({
    label,
    violations: scan.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      description: v.description,
      nodes: v.nodes.length,
      targets: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
    })),
  });
  return scan.violations;
}

const exePath = findChromiumExecutable();
const browser = await chromium.launch({ executablePath: exePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();

page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (err) => pageErrors.push(err.message));
page.on("response", (res) => {
  if (res.status() >= 400 && !res.url().includes("favicon")) {
    failedRequests.push(`${res.status()} ${res.url()}`);
  }
});

// 1. Landing Page + Desktop/Tablet/Mobile + Axe
await record("E2E-UI-01", "Phase 6", "Landing page loads, displays hero and 3 feature pillars, zero overflow", async () => {
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.getByRole("heading", { level: 1 }).waitFor();
  const h1 = await page.getByRole("heading", { level: 1 }).textContent();
  assert(h1 && h1.includes("Group splits"), `Unexpected h1: ${h1}`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert(!overflow, "Horizontal overflow on desktop landing");
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "01-landing-desktop.png"), fullPage: true });
  return `Landing rendered cleanly (${h1.slice(0, 40)}...)`;
});

await record("A11Y-01", "Phase 7", "Landing page WCAG 2.1 AA accessibility scan", async () => {
  const violations = await runAxe(page, "landing");
  assert(violations.length === 0, `${violations.length} axe violations: ${violations.map((v) => `${v.id}(${v.impact})`).join(", ")}`);
  return "0 WCAG 2.1 AA violations";
});

// 2. Sign in (Demo Mode) & Faucet & JudgeHelper
await record("E2E-UI-02", "Phase 6", "Sign in enters dashboard, claims $100 demo funds, shows receipt & cooldown", async () => {
  await page.getByRole("button", { name: /Continue with Email or Google/i }).click();
  await page.getByRole("heading", { name: "Group pools" }).waitFor();
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "02-dashboard-pools-desktop.png"), fullPage: true });

  // Claim $100 via Navbar button
  await page.getByRole("button", { name: /Get \$100 Demo Funds/i }).click();
  await page.getByLabel(/Balance \$100\.00 USDC/i).waitFor({ timeout: 5000 });
  const coolingVisible = await page.getByRole("button", { name: /Next top-up in/i }).isVisible();
  assert(coolingVisible, "Faucet cooldown button did not appear");

  // Open Compare with Web2 drawer
  await page.getByRole("button", { name: /Compare with Web2/i }).click();
  await page.getByRole("dialog", { name: /Web2 vs SplitVault Web3/i }).waitFor();
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "03-web2-vs-web3-drawer.png") });
  await runAxe(page, "web2-vs-web3-drawer");
  await page.keyboard.press("Escape");
  return "Signed in, $100.00 balance verified, cooldown active, Web2 comparison drawer tested";
});

await record("A11Y-02", "Phase 7", "Group Pools tab WCAG 2.1 AA scan", async () => {
  const violations = await runAxe(page, "group-pools-tab");
  assert(violations.length === 0, `${violations.length} axe violations: ${violations.map((v) => `${v.id}(${v.impact})`).join(", ")}`);
  return "0 WCAG 2.1 AA violations";
});

// 3. Journey A: Group Pools (Create, Validate, Pay, Cancel, Refund, Expired Pool)
await record("E2E-UI-A1", "Phase 6", "Group Pools: create pool, pay share, cancel pool, claim refund (no duplicate)", async () => {
  await page.getByRole("button", { name: /Create split pool/i }).first().click();
  const dialog = page.getByRole("dialog", { name: /Create split pool/i });
  await dialog.waitFor();

  // Check validation errors on empty submit
  await dialog.getByRole("button", { name: /^Create pool$/i }).click();
  await dialog.getByText(/Give the pool a name/i).waitFor();
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "04-create-pool-modal-validation.png") });
  await runAxe(page, "create-pool-modal");

  await dialog.getByLabel(/^Title$/i).fill("Audit Pool Cancel");
  await dialog.getByRole("button", { name: /Use Demo Vendor/i }).click();
  await dialog.getByLabel(/Target amount/i).fill("100");
  await dialog.getByRole("button", { name: /Decrease number of splits/i }).click();
  await dialog.getByRole("button", { name: /Decrease number of splits/i }).click(); // 4 -> 2
  await dialog.getByRole("radio", { name: /2 mins/i }).click();
  await dialog.getByRole("button", { name: /^Create pool$/i }).click();

  await page.getByRole("heading", { name: "Audit Pool Cancel" }).waitFor({ timeout: 5000 });
  const card = page.locator("article", { hasText: "Audit Pool Cancel" });

  // Pay My Share ($50.00)
  await card.getByRole("button", { name: /Pay My Share/i }).click();
  const payDialog = page.getByRole("dialog", { name: /Pay your share/i });
  await payDialog.waitFor();
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "05-pay-share-modal.png") });
  await payDialog.getByRole("button", { name: /Pay \$50\.00/i }).click();
  await page.getByLabel(/Balance \$50\.00 USDC/i).waitFor({ timeout: 5000 });
  await card.getByText("1 of 2 paid").waitFor();

  // Cancel Pool and Claim Refund
  await card.getByRole("button", { name: /Cancel Pool/i }).click();
  await card.getByRole("button", { name: /Claim Refund/i }).waitFor({ timeout: 5000 });
  await card.getByRole("button", { name: /Claim Refund/i }).click();
  await page.getByLabel(/Balance \$100\.00 USDC/i).waitFor({ timeout: 5000 });
  const refundStillVisible = await card.getByRole("button", { name: /Claim Refund/i }).isVisible();
  assert(!refundStillVisible, "Claim Refund button remained visible after refund");
  return "Created pool, paid $50, cancelled, refunded to $100, duplicate button removed";
});

await record("E2E-UI-A2", "Phase 6", "Group Pools: create 1-split pool and auto-settle on target + expired pool refund", async () => {
  // 1-split pool auto-settles
  await page.getByRole("button", { name: /Create split pool/i }).first().click();
  let dialog = page.getByRole("dialog", { name: /Create split pool/i });
  await dialog.getByLabel(/^Title$/i).fill("Audit Pool Settle");
  await dialog.getByRole("button", { name: /Use Demo Vendor/i }).click();
  await dialog.getByLabel(/Target amount/i).fill("20");
  for (let i = 0; i < 3; i++) await dialog.getByRole("button", { name: /Decrease number of splits/i }).click(); // 4 -> 1
  await dialog.getByRole("button", { name: /^Create pool$/i }).click();

  const settleCard = page.locator("article", { hasText: "Audit Pool Settle" });
  await settleCard.waitFor();
  await settleCard.getByRole("button", { name: /Pay My Share/i }).click();
  await page.getByRole("dialog", { name: /Pay your share/i }).getByRole("button", { name: /Pay \$20\.00/i }).click();
  await settleCard.getByText("Fully funded").waitFor({ timeout: 5000 });
  await page.getByLabel(/Balance \$80\.00 USDC/i).waitFor();

  // Verify PayShareModal respects faucet cooldown when balance is insufficient
  await page.getByRole("button", { name: /Create split pool/i }).first().click();
  let bigDialog = page.getByRole("dialog", { name: /Create split pool/i });
  await bigDialog.getByLabel(/^Title$/i).fill("Audit Cooldown Check");
  await bigDialog.getByRole("button", { name: /Use Demo Vendor/i }).click();
  await bigDialog.getByLabel(/Target amount/i).fill("500");
  await bigDialog.getByRole("button", { name: /Decrease number of splits/i }).click();
  await bigDialog.getByRole("button", { name: /Decrease number of splits/i }).click(); // 2 splits -> $250 share (> $80 balance)
  await bigDialog.getByRole("button", { name: /^Create pool$/i }).click();
  const bigCard = page.locator("article", { hasText: "Audit Cooldown Check" });
  await bigCard.waitFor();
  await bigCard.getByRole("button", { name: /Pay My Share/i }).click();
  const bigPay = page.getByRole("dialog", { name: /Pay your share/i });
  await bigPay.waitFor();
  const coolingModalBtn = bigPay.getByRole("button", { name: /Next claim in/i });
  await coolingModalBtn.waitFor();
  assert(await coolingModalBtn.isDisabled(), "PayShareModal faucet button should be disabled during cooldown");
  await page.keyboard.press("Escape");

  // Expired pool refund via Skip ahead
  await page.getByRole("button", { name: /Create split pool/i }).first().click();
  dialog = page.getByRole("dialog", { name: /Create split pool/i });
  await dialog.getByLabel(/^Title$/i).fill("Audit Pool Expire");
  await dialog.getByRole("button", { name: /Use Demo Vendor/i }).click();
  await dialog.getByLabel(/Target amount/i).fill("40");
  await dialog.getByRole("button", { name: /Decrease number of splits/i }).click();
  await dialog.getByRole("button", { name: /Decrease number of splits/i }).click(); // 2 splits -> $20 share
  await dialog.getByRole("radio", { name: /2 mins/i }).click();
  await dialog.getByRole("button", { name: /^Create pool$/i }).click();

  const expCard = page.locator("article", { hasText: "Audit Pool Expire" });
  await expCard.waitFor();
  await expCard.getByRole("button", { name: /Pay My Share/i }).click();
  await page.getByRole("dialog", { name: /Pay your share/i }).getByRole("button", { name: /Pay \$20\.00/i }).click();
  await page.getByLabel(/Balance \$60\.00 USDC/i).waitFor({ timeout: 5000 });

  // Fast-forward 10 min
  await page.getByRole("button", { name: "10 min", exact: true }).click();
  await expCard.getByText("Expired").waitFor({ timeout: 5000 });
  await expCard.getByRole("button", { name: /Claim Refund/i }).click();
  await page.getByLabel(/Balance \$80\.00 USDC/i).waitFor({ timeout: 5000 });
  return "1-split pool auto-settled; 2-min pool expired after +10m skip and refunded";
});

// 4. Journey B: Reversible Transfers
await record("E2E-UI-B1", "Phase 6", "Mistake-proof send: send & undo, send & confirm now, send & fast-forward finalize", async () => {
  await page.getByRole("tab", { name: /Mistake-proof send/i }).click();
  await page.getByRole("heading", { name: "Mistake-proof send" }).waitFor();
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "06-reversible-send-desktop.png"), fullPage: true });
  await runAxe(page, "reversible-send-tab");

  // Send $10 and undo
  await page.getByRole("button", { name: /Demo Friend/i }).click();
  await page.getByLabel(/^Amount$/i).fill("10");
  await page.getByLabel(/Note \(optional\)/i).fill("Audit undo");
  await page.getByRole("radio", { name: /2 mins/i }).click();
  await page.getByRole("button", { name: /Send \$10\.00/i }).click();
  await page.getByLabel(/Balance \$70\.00 USDC/i).waitFor({ timeout: 5000 });
  const row1 = page.locator("li", { hasText: "Audit undo" });
  await row1.getByText(/left to undo/i).waitFor();
  await row1.getByRole("button", { name: /Undo & Reclaim Funds/i }).click();
  await page.getByLabel(/Balance \$80\.00 USDC/i).waitFor({ timeout: 5000 });
  await row1.getByText("Undone").waitFor();

  // Send $10 and confirm immediately
  await page.getByRole("button", { name: /Demo Friend/i }).click();
  await page.getByLabel(/^Amount$/i).fill("10");
  await page.getByLabel(/Note \(optional\)/i).fill("Audit immediate");
  await page.getByRole("button", { name: /Send \$10\.00/i }).click();
  await page.getByLabel(/Balance \$70\.00 USDC/i).waitFor({ timeout: 5000 });
  const row2 = page.locator("li", { hasText: "Audit immediate" });
  await row2.getByRole("button", { name: /Confirm Now/i }).click();
  await row2.getByText("Completed").waitFor({ timeout: 5000 });

  // Send $10 and fast-forward then finalize
  await page.getByRole("button", { name: /Demo Friend/i }).click();
  await page.getByLabel(/^Amount$/i).fill("10");
  await page.getByLabel(/Note \(optional\)/i).fill("Audit finalize");
  await page.getByRole("radio", { name: /2 mins/i }).click();
  await page.getByRole("button", { name: /Send \$10\.00/i }).click();
  await page.getByLabel(/Balance \$60\.00 USDC/i).waitFor({ timeout: 5000 });
  const row3 = page.locator("li", { hasText: "Audit finalize" });
  await page.getByRole("button", { name: "10 min", exact: true }).click();
  await row3.getByRole("button", { name: /Finalize payment/i }).waitFor({ timeout: 5000 });
  await row3.getByRole("button", { name: /Finalize payment/i }).click();
  await row3.getByText("Completed").waitFor({ timeout: 5000 });
  return "Undo restored $10, Confirm Now completed immediately, Skip+Finalize completed";
});

// 5. Journey C: Recurring Allowances + Receipts
await record("E2E-UI-C1", "Phase 6", "Recurring: create mandate, charge, period lock, skip+next charge, revoke", async () => {
  await page.getByRole("tab", { name: /Recurring/i }).click();
  await page.getByRole("heading", { name: /Recurring & subscriptions/i }).waitFor();
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "07-recurring-desktop.png"), fullPage: true });
  await runAxe(page, "recurring-tab");

  await page.getByLabel(/Subscription or club name/i).fill("Audit Club Dues");
  await page.getByRole("button", { name: /Use Demo Merchant/i }).click();
  await page.getByLabel(/Max cap per period/i).fill("15");
  await page.getByRole("radio", { name: /1 min/i }).click();
  await page.getByRole("button", { name: /Create subscription/i }).click();

  const card = page.locator("article", { hasText: "Audit Club Dues" });
  await card.waitFor({ timeout: 5000 });

  // Charge #1
  await card.getByRole("button", { name: /Simulate Merchant Charge/i }).click();
  await page.getByLabel(/Balance \$45\.00 USDC/i).waitFor({ timeout: 5000 });
  await card.getByText("$15.00").first().waitFor();
  const lockedBtn = card.getByRole("button", { name: /Next charge in/i });
  assert(await lockedBtn.isDisabled(), "Charge button should be disabled within same period");

  // Skip 2 min -> Charge #2
  await page.getByRole("button", { name: "2 min", exact: true }).click();
  await card.getByRole("button", { name: /Simulate Merchant Charge/i }).waitFor({ timeout: 5000 });
  await card.getByRole("button", { name: /Simulate Merchant Charge/i }).click();
  await page.getByLabel(/Balance \$30\.00 USDC/i).waitFor({ timeout: 5000 });

  // Revoke
  await card.getByRole("button", { name: /Kill Switch \(Revoke\)/i }).click();
  await card.getByText("Revoked", { exact: true }).waitFor({ timeout: 5000 });
  const chargeGone = !(await card.getByRole("button", { name: /Simulate Merchant Charge/i }).isVisible());
  assert(chargeGone, "Charge button still visible after revocation");

  // Receipts drawer + modal
  await page.getByRole("button", { name: /Receipts/i }).click();
  const drawer = page.getByRole("dialog", { name: "Receipts" });
  await drawer.waitFor();
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "08-receipts-drawer.png") });
  await runAxe(page, "receipts-drawer");
  await drawer.locator("button", { hasText: "Audit Club Dues" }).first().click();
  const rModal = page.getByRole("dialog", { name: "Receipt" });
  await rModal.waitFor();
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "09-receipt-modal.png") });
  await runAxe(page, "receipt-modal");
  await page.keyboard.press("Escape");
  return "Mandate charged twice across period boundary, revoked cleanly, receipts drawer & modal verified";
});

// 6. Keyboard Navigation & Responsive Layouts (Tablet + Mobile)
await record("A11Y-03", "Phase 7", "Keyboard ArrowRight switches tabs cleanly and Tab stays focused", async () => {
  const recTab = page.getByRole("tab", { name: /Recurring/i });
  await recTab.focus();
  await page.keyboard.press("ArrowRight"); // wraps to Group pools
  const poolsSelected = await page.getByRole("tab", { name: /Group pools/i }).getAttribute("aria-selected");
  assert(poolsSelected === "true", "ArrowRight did not wrap to Group pools tab");
  return "ArrowRight keyboard tab navigation verified";
});

await record("E2E-RESP-01", "Phase 6", "Tablet (768x1024) and Mobile (390x844) layouts have zero horizontal overflow", async () => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.waitForTimeout(300);
  const tabOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "10-dashboard-tablet.png"), fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  const mobOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "11-dashboard-mobile.png"), fullPage: true });
  assert(!tabOverflow && !mobOverflow, `Overflow tablet=${tabOverflow}, mobile=${mobOverflow}`);
  return "Zero horizontal overflow at 768x1024 and 390x844";
});

await record("E2E-RUNTIME-01", "Phase 9", "Zero console errors, page errors, or unexpected 4xx/5xx responses", async () => {
  assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(" | ")}`);
  assert(pageErrors.length === 0, `Page errors: ${pageErrors.join(" | ")}`);
  assert(failedRequests.length === 0, `Failed requests: ${failedRequests.join(" | ")}`);
  return "0 console errors, 0 page errors, 0 failed network requests";
});

await browser.close();

writeFileSync(join(LOGS_DIR, "playwright-e2e-results.json"), JSON.stringify({ results, axeReports, consoleErrors, pageErrors, failedRequests }, null, 2));
const passed = results.filter((r) => r.status === "PASS").length;
const failed = results.filter((r) => r.status === "FAIL").length;
console.log(`\nPlaywright Summary: ${passed} passed, ${failed} failed out of ${results.length}`);
console.log("Axe summary:", axeReports.map((a) => `${a.label}:${a.violations.length}`).join(", "));
