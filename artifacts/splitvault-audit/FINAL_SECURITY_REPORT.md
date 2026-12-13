# SplitVault — Final Security & Credential Hygiene Report

## 1. Smart Contract Security Verification
- **Build & Sizes:** `forge build --sizes` compiled `40` files (`Solc 0.8.24`) with `0` errors; max runtime size is `GroupPoolEscrow` (`4,683 B`, leaving `19,893 B` margin under EIP-170).
- **Test & Invariant Suite:** `89/89` tests (`91` CSV rows) passed across 7 suites with `--fuzz-runs 1000 --fuzz-seed 0x20261212` (`232.67s`), including `SplitVaultInvariantTest` (`256` runs, `128,000` calls) and adversarial tests (`ReentrantMockUSDC`, `FalseReturnToken`).
- **Coverage:** `100.00%` Lines (`168/168`), `100.00%` Statements (`234/234`), `100.00%` Branches (`58/58`), `100.00%` Functions (`31/31`).
- **Slither:** `16` contracts analyzed with `102` detectors (`final-release-slither.log`): `0` Critical/High findings; `10` expected findings (`RecurringAllowance.executeCharge` `arbitrary-send-erc20` by pull-payment mandate design, `DemoUSDC.faucetAvailableAt` `last == 0` check, and `8` `block.timestamp` comparisons).

---

## 2. Merchant Charge API Security (`SplitVault/frontend/src/app/api/demo-merchant/charge/route.ts`)

| Control Verified | Implementation Details | Limitation / Scope |
| --- | --- | --- |
| **Concurrency & Nonce Race** | `inflightMandates` Set rejects concurrent calls on same `mandateId` with `409 duplicate-transaction`; `serializeMerchantTx` chains `wallet.writeContract` calls sequentially to protect merchant signer nonces. | Single-process memory (`Map`/`Set`); multi-instance production should set `FASTAPI_INTERNAL_URL` + `INTERNAL_SERVICE_KEY` to use PostgreSQL locks/rate limits. |
| **Idempotency** | `Idempotency-Key` regex validated (`400 bad-request`); 5-minute TTL cache returns cached `200` `{ hash }` on identical retry or `409 idempotency-conflict` on mismatched payload; only `200` responses cached so `503` transient RPC errors can retry. | Single-process memory cache (`idempotencyStore`). |
| **Spoofed Proxy / Rate Limit** | Ignores client `X-Forwarded-For`; resolves caller from `x-vercel-forwarded-for` (or `x-real-ip` only if `TRUST_PROXY_HEADERS === "true"`), else `"shared-demo-caller"`. Three-layer limits: `40/min` global, `12/min` IP or `24/min` shared, `6/min` per mandate (`429 rate-limited`). | Single-process in-memory sliding window (`hits`). |
| **Input & Auth Validation** | Rejects non-object/null/array JSON, invalid `mandateId` / `amount` strings, zero `mandateId`/`amount` (`400`), wrong payee (`400 not-demo-merchant`), revoked mandate (`400`), over-cap charge (`400`). Onchain `RecurringAllowance` remains final authority. | Intentionally unauthenticated for throwaway local/testnet demo payee (`DEMO_MERCHANT_PRIVATE_KEY`). |
| **Safe Error Redaction** | Uses `toVaultError` (`SplitVault/frontend/src/lib/errors.ts`), logs only `friendly.code`, and returns plain-English JSON without private keys, RPC URLs, or stack traces. Verified live with RPC unreachable -> `503 {"code":"network", ...}`. | None. |

---

## 3. Credential Hygiene & Secret Scan
- **Deleted Exposed File:** `backend/env.env` does not exist (`backend_env_exists: False`).
- **Gitignore Rules:** Both `backend/.gitignore` and `SplitVault/.gitignore` ignore `env.env`, `.env`, and `.env.*` (preserving `!.env.example`).
- **Local Env Safety:** `SplitVault/frontend/.env.local` holds local Anvil configuration and well-known public Foundry Account #1 test merchant key only; `FASTAPI_INTERNAL_URL`, `INTERNAL_SERVICE_KEY`, and `NEXT_PUBLIC_PRIVY_APP_ID` are cleared. `.env.example` templates across `backend/`, `SplitVault/contracts/`, and `SplitVault/frontend/` contain placeholders only.
- **Git History Check:** Confirmed `.git` directory does not exist (`git_exists: False`); workspace is an extracted archive.
- **Secret Scan (`final-release-secret-scan.log`):** Scanned `230` repo/config/test files and `669` compiled `.next/static` assets -> `0` exposed real secrets.

### Mandatory Owner Credential Rotation Checklist (Before Any Live/Public Deployment)
1. Rotate the Supabase PostgreSQL password (`DATABASE_URL` / `DATABASE_DIRECT_URL`) in Supabase Dashboard.
2. Regenerate `INTERNAL_SERVICE_KEY` (`openssl rand -hex 32`) in Render and Vercel.
3. Regenerate `CRON_SECRET` (`openssl rand -hex 32`) in Render.
4. Retire/sweep the old throwaway `DEMO_MERCHANT_PRIVATE_KEY` wallet if it ever held Base Sepolia funds.
5. If an upstream GitHub repository has commit history containing `backend/env.env` or prior `.env.local`, scrub with `git filter-repo --invert-paths --path backend/env.env --path SplitVault/frontend/.env.local` after rotating keys.
