# End-to-End Test & Accessibility Report

**Browser:** Headless Chromium (`Playwright 1.66.0` + `@axe-core/playwright`)  
**App Server:** Next.js `15.5.29` (`http://localhost:3000`, kept running)  
**Local Chain:** Anvil `1.10.1` (`http://127.0.0.1:8545`, Chain ID `84532`, kept running)  

## 1. Execution Scope Distinction
- **Browser UI Journeys (`E2E-UI-*`, `A11Y-*`, `E2E-RESP-*`):** Executed in real headless Chromium against `http://localhost:3000` in Demo Mode (since `NEXT_PUBLIC_PRIVY_APP_ID` is unset). Verified all 3 tabs, modals, receipts drawer/modal, simulated time fast-forward, keyboard navigation, responsive viewports, and `axe-core` WCAG 2.1 AA compliance.
- **On-Chain + API Journeys (`WEB3-*`, `E2E-OC-*`, `API-*`):** Executed directly against the **live local Anvil blockchain (`84532`)** and the **hardened Next.js API route** (`POST http://127.0.0.1:3000/api/demo-merchant/charge`) across 4 distinct Anvil accounts (`#0`, `#1 Demo Merchant`, `#2`, `#3 Vendor`), using `evm_increaseTime` + `evm_mine`.

## 2. E2E Journey Verification Summary

### Journey A — Group Pools (`100% PASS`)
- **Browser UI (`E2E-UI-A1`, `E2E-UI-A2`):** Faucet claim + cooldown verified, pool creation + validation verified, share payment (`$50.00` -> `1 of 2 paid`), cancellation + refund (duplicate `"Claim Refund"` button removed), `PayShareModal` cooldown disabled state verified, 1-split auto-settlement, and expired pool refund via `"Skip ahead"`.
- **On-Chain Anvil (`E2E-OC-A1..A3`):** Multi-account `faucet()` + cooldown verified; pool #16 auto-settled `150 USDC` to vendor (#3) with `PoolSettled` event; pool #17 cancelled & refunded `40 USDC` with duplicate claim reverting; pool #18 expired after `+61s` and refunded `30 USDC`.

### Journey B — Reversible Transfers (`100% PASS`)
- **Browser UI (`E2E-UI-B1`):** Send `$10.00` (2-min window) -> countdown -> `"Undo & Reclaim Funds"` restores `$10.00`; `"Confirm Now"` completes immediately; `"Skip ahead"` + `"Finalize payment"` completes cleanly.
- **On-Chain Anvil (`E2E-OC-B1..B3`):** `20 USDC` escrow verified & cancelled for refund; unauthorized recipient `confirmImmediate` rejected while sender `confirmImmediate` paid `+15 USDC`; premature `finalizeTransfer` rejected, then finalized after `+61s` (`+25 USDC`) with duplicate `finalizeTransfer` rejected.

### Journey C — Recurring Allowances & Hardened Merchant API (`15/15 PASS`)
- **Browser UI (`E2E-UI-C1`):** Created `"Audit Club Dues"` (`$15.00` / `1 min` to Demo Merchant) -> charged `$15.00` -> period lock (`Next charge in ...`) -> skipped `2 min` -> charged second `$15.00` -> `"Kill Switch (Revoke)"` -> `"Revoked"` badge & charge button removed -> Receipts drawer & modal verified.
- **On-Chain + Hardened Next.js API (`API-01..07`):**
  - Valid charge (`API-01`): `200` + tx hash, merchant (#1) balance `+15 USDC`.
  - Rule enforcement (`API-02`): excessive charge (`400 AmountExceedsMax`), same-period duplicate (`400 PeriodNotElapsed`).
  - Concurrent charges (`API-03`): `Promise.all` -> **`200` + `409 duplicate-transaction`**, `totalCharged = 30 USDC`.
  - Revocation (`API-04`): revoked mandate rejected with `400 MandateNotActive`.
  - Input & header validation (`API-05`, `API-06-BUG-REPRO`): malformed JSON, `{}`, `mandateId:"0"`, `amount:"0"`, invalid `Idempotency-Key`, unknown/non-merchant mandates, `null`, `[]`, `"hello"`, `123` all returned `400`.
  - Idempotency & anti-spoofing (`API-07`): `Idempotency-Key` replay returned `200` with identical hash; reused key with different payload returned `409 idempotency-conflict`; rotating `X-Forwarded-For` still hit `429 rate-limited`.

## 3. Accessibility (`axe-core` WCAG 2.1 AA) & Visual Layout
- **0 WCAG 2.1 AA violations** across all 8 views (`landing`, `web2-vs-web3-drawer`, `group-pools-tab`, `create-pool-modal`, `reversible-send-tab`, `recurring-tab`, `receipts-drawer`, `receipt-modal`).
- **Keyboard & Responsive:** `ArrowRight` tab switching, `Escape` modal closing, `0` horizontal overflow at `1440x900`, `768x1024`, and `390x844`; `0` console/page/network errors.
- **Fresh Screenshots (`artifacts/splitvault-audit/screenshots/`):** 11 PNG captures updated post-remediation.
