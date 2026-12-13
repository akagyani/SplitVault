# Frontend & API Audit Report

**Workspace:** `SplitVault/frontend/`  
**Stack:** Next.js `15.5.29` (App Router, Turbopack), React `19.1.0`, TypeScript `5`, Tailwind CSS `4`, `viem 2.58.13`, `@privy-io/react-auth 3.53.1`  

## 1. Static Checks & Production Build
| Check | Command | Baseline | Post-Remediation | Notes |
| --- | --- | --- | --- | --- |
| TypeScript | `npx.cmd tsc --noEmit` | PASS | PASS | 0 errors |
| ESLint | `npm.cmd run lint` | PASS | PASS | 0 errors / 0 warnings |
| Production Build | `npm.cmd run build` | PASS | PASS | Compiled in 17.1s; `/` `26.5 kB` (`203 kB` First Load JS); shared `185 kB`; `/api/demo-merchant/charge` dynamic |
| Client Secret Scan | `Select-String` on `.next/static/chunks/*.js` & `src/` | PASS | PASS | 0 server-only env names/keys in client bundle |

## 2. Architecture & Component Inspection
- **Providers (`AppProviders.tsx`, `Web3Provider.tsx`, `LiveWeb3Provider.tsx`):** Clean separation between `DemoBridge` (in-memory `DemoEngine`) and `LiveWeb3Provider` (dynamically imported only when `NEXT_PUBLIC_PRIVY_APP_ID` and all 4 contract addresses are present).
- **State & Money Math (`contracts.ts`, `derive.ts`, `useSplitVault.ts`, `useTxRunner.ts`, `useReceipts.tsx`):**
  - All monetary math uses `bigint` base units (`1_000_000n` = $1.00 USDC, 6 decimals) with integer regex parsing (`parseUSDC`) and truncation in `formatUSDC`.
  - `useTxRunner.ts` enforces global write locking (`locked = pendingKey !== null || busy !== null`).
  - `useReceipts.tsx` persists live receipts per wallet address in `localStorage` and keeps Demo Mode receipts in memory.
- **API Route (`src/app/api/demo-merchant/charge/route.ts`):**
  - Supports thin-adapter forwarding (`FASTAPI_INTERNAL_URL` + `INTERNAL_SERVICE_KEY`) or standalone viem signing (`DEMO_MERCHANT_PRIVATE_KEY`) only when `mandate.payee == account.address`.
  - Enforces input schema validation, `Idempotency-Key` replay/conflict handling, 3-layer rate limiting (`global`, `caller`, `per-mandate`) without trusting `X-Forwarded-For`, per-mandate concurrency locking (`409`), nonce serialization (`serializeMerchantTx`), `10s` RPC timeout, `simulateContract`, and `MandateCharged` log confirmation.

## 3. Issues Found & Remediated
1. **[HIGH / API-01] Concurrent Charge Nonce Collision -> HTTP 500 (`route.ts`):** Fixed with `inflightMandates` lock (`409 duplicate-transaction`) + `serializeMerchantTx` queue + nonce RPC error handling.
2. **[MEDIUM / API-02] JSON `null` / Non-Object Body Crash -> HTTP 500 (`route.ts`):** Fixed with explicit object validation returning `400 bad-request`.
3. **[MEDIUM / API-03] Spoofable `X-Forwarded-For` & Missing Idempotency (`route.ts`):** Removed blind `X-Forwarded-For` trust; added per-mandate (`6/min`) + global (`40/min`) rate limiting and 5-min `Idempotency-Key` cache (`200` replay / `409` conflict); documented single-process limitation vs FastAPI PostgreSQL backing.
4. **[MEDIUM / A11Y-01] WCAG 2.5.3 `label-content-name-mismatch` (`Navbar.tsx`):** Fixed decorative `{initial}` `aria-hidden="true"` and `sr-only` accessible name; `0` `axe-core` violations across all 8 views.
5. **[LOW / UX-01] `PayShareModal.tsx` Faucet Cooldown Ignored:** Reused `useDemoFaucet()` so cooldown countdown disables the button cleanly.
6. **[LOW / HYD-01] `JudgeHelper.tsx` Initial `localStorage` Read:** Moved `readOpen()` into `useEffect` to prevent SSR hydration mismatch.
7. **[LOW / DEAD-01] Unused `@stripe/stripe-js` (`package.json`):** Removed unused dependency and patched `postcss`/`ws`/`viem`/`@privy-io/react-auth`.
