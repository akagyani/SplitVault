# Final Remediation Report

**Project:** SplitVault (Code Relay 5.0 — IIT Bhubaneswar, Web3 Track Sub-Track 04)  
**Target Network:** Base Sepolia (`chainId: 84532`) | **Local Test Chain:** Anvil (`http://127.0.0.1:8545`, `--chain-id 84532`)  
**Live Local URL:** `http://localhost:3000` (kept running)  

---

## 1. Executive Summary of Remediations

Following the initial pre-submission audit (`130 PASS`, `6 FAIL`, `7 BLOCKED` across 143 tracked checks), all remediable security, API, dependency, accessibility, UX, and configuration issues were resolved and verified end-to-end:

- **Credentials & Secret Hygiene (`FE-SEC-01` — FAIL -> PASS):**
  - Deleted `backend/env.env` (which contained populated Supabase `DATABASE_URL`, `DATABASE_DIRECT_URL`, `DEMO_MERCHANT_PRIVATE_KEY`, `INTERNAL_SERVICE_KEY`, and `CRON_SECRET`) from the working tree.
  - Added `env.env` to both `backend/.gitignore` and `SplitVault/.gitignore`.
  - Replaced `SplitVault/frontend/.env.local` with **safe local Anvil configuration only** (the 4 local Anvil contract addresses, `http://127.0.0.1:8545`, and public Foundry/Anvil Account #1 test merchant key/address; removed `FASTAPI_INTERNAL_URL` and `INTERNAL_SERVICE_KEY`).
  - Confirmed `0` hardcoded secrets in source code or client JS chunks. *(Note: no `.git` history exists in this extracted archive; upstream Git history cleanup instructions and secret rotation checklist are provided below.)*
- **Merchant Charge API Hardening (`route.ts` — FAIL -> PASS):**
  - Eliminated blind trust of client-supplied `X-Forwarded-For` headers (uses `x-vercel-forwarded-for` or `x-real-ip` only when `TRUST_PROXY_HEADERS === "true"`, else shared caller bucket).
  - Enforced three-layer rate limiting (`global <= 40/min`, `caller <= 12/min IP / 24/min shared`, `per-mandate <= 6/min`) so rotating `X-Forwarded-For` cannot bypass limits (`API-07` PASS).
  - Added `Idempotency-Key` replay caching and conflict detection (`409 idempotency-conflict`) with a 5-minute TTL.
  - Ordered `inflightMandates` concurrency lock before rate-limit consumption (`409 duplicate-transaction`) + added `serializeMerchantTx` nonce serialization across mandates (`API-03` PASS).
  - Added strict non-object/null/array JSON guard (`400 bad-request`), zero `mandateId`/`amount` rejection (`400`), `10s` RPC timeout, and `503`/`409` status mapping (`API-05`, `API-06-BUG-REPRO` PASS).
- **Frontend Dependency Remediation (`FE-AUDIT-01` — 16 vulns -> 10 unexploitable transitive `zod` nodes):**
  - Removed unused `@stripe/stripe-js` (`^1.54.2`) from `SplitVault/frontend/package.json`.
  - Upgraded `@privy-io/react-auth` (`3.52.2 -> 3.53.1`) and `viem` (`2.58.10 -> 2.58.13`).
  - Added semver-minor `"overrides"` for `"postcss": "^8.5.35"` and `"ws": "^8.23.2"`, eliminating **all 4 `postcss` advisories**, **all `ws` advisories**, and **all `viem` advisories** (`0` vulnerabilities in `next`, `postcss`, `viem`, and `ws`).
  - **Remaining 10 Nodes (`FE-AUDIT-01`):** Trace via `npm ls zod` & `npm audit` confirms `@privy-io/react-auth@3.53.1 -> @walletconnect/ethereum-provider@2.26.0 -> @reown/appkit@1.8.19 -> @reown/appkit-wallet@1.8.19 -> zod@3.22.4` (`GHSA-mrhx-c7xc-m3w5`, plus `abitype@1.2.3`/`1.3.0`). Inspected `W3mFrameSchema.js` — Reown Web3Modal embedded social frame is never initialized (`loginMethods: ["email", "google"]`, `showWalletLoginFirst: false`) -> **LOW / UNEXPLOITABLE**. Avoided breaking `zod` v3->v4 jump and Privy `2.19.2` downgrade.
- **Accessibility, UX, Hydration & Docs Fixes (`A11Y-01`, `UX-01`, `HYD-01`, `DOC-01` — FAIL -> PASS):**
  - `Navbar.tsx`: Fixed WCAG 2.5.3 `label-content-name-mismatch` on the profile copy button (`0` `axe-core` violations across all 8 views).
  - `PayShareModal.tsx`: Reused `useDemoFaucet()` so the insufficient-balance faucet button respects the 60s cooldown.
  - `JudgeHelper.tsx`: Synced `localStorage` collapse state in `useEffect` to prevent SSR hydration mismatch.
  - `SplitVault/contracts/.env.example`: Added missing template referenced by `SplitVault/README.md`.
- **Backend Python Investigation & `PY-AUDIT-01` Remediation (`BLK-PY312` -> `13/13 PASS` + `pip-audit` **`0` vulns**):**
  - Created isolated Python 3.12.10 venv (`backend/.venv`), unblocking `bitarray` (`_bitarray.pyd`) and `tests/test_auth.py`.
  - Upgraded `backend/pyproject.toml` (`"pytest>=9.0.3,<10.0.0"`, `"pytest-asyncio>=0.24.0,<2.0.0"`) and `backend/.venv` to `pytest 9.2.0` + `pytest-asyncio 1.5.0`. Re-ran `pip_audit` (`No known vulnerabilities found`, `PY-AUDIT-01` **PASS**) and verified `13/13` tests pass in `tests/test_auth.py`, `tests/test_repositories.py`, `tests/test_security_and_schemas.py` (`3.59s`).
  - Checked WSL (`not installed`) and Docker daemon (`stopped`); confirmed the remaining 5 backend pytest suites (`test_api.py`, `test_base_sepolia_integration.py`, `test_blockchain.py`, `test_e2e_workflows.py`, `test_indexer_and_merchant.py`) remain **`BLOCKED`** on this Windows host because Windows Application Control blocks `_regex.pyd` (`parsimonious -> eth_abi -> eth_account/web3`).

---

## 2. Credential Rotation & Git History Guidance

| Credential Previously in `backend/env.env` / `.env.local` | Status in Working Tree | Required Owner Action |
| --- | --- | --- |
| `DATABASE_URL` / `DATABASE_DIRECT_URL` (Supabase PostgreSQL) | **Removed** (`backend/env.env` deleted) | Rotate Supabase DB password in Supabase Dashboard |
| `DEMO_MERCHANT_PRIVATE_KEY` (throwaway testnet key) | **Removed** (`backend/env.env` deleted; `.env.local` uses public Anvil #1 key only) | Retire/sweep throwaway testnet wallet if ever funded |
| `INTERNAL_SERVICE_KEY` (64-char hex) | **Removed** from both `backend/env.env` and `frontend/.env.local` | Regenerate (`openssl rand -hex 32`) in Render & Vercel |
| `CRON_SECRET` (64-char hex) | **Removed** (`backend/env.env` deleted) | Regenerate (`openssl rand -hex 32`) in Render |
| `FASTAPI_INTERNAL_URL` (Render service URL) | **Removed** from `frontend/.env.local` | Re-set in Vercel Production Env only when deploying |

**Git History Note:** This workspace is an extracted ZIP archive (`SplitVault-main`) with no `.git` directory. If an upstream Git repository exists on GitHub containing `backend/env.env` or `SplitVault/frontend/.env.local` in prior commits, run `git filter-repo --invert-paths --path backend/env.env --path SplitVault/frontend/.env.local` on a fresh mirror clone after rotating all exposed credentials, then force-push with team coordination.

---

## 3. Initial vs. Final Verification Summary

| Metric | Initial Baseline | Final Post-Remediation |
| --- | ---: | ---: |
| **Total Tracked Tests (`TEST_RESULTS.csv`)** | **143** | **143** |
| **PASS** | 130 | **139** |
| **FAIL** | 6 | **1** (`FE-AUDIT-01` unexploitable transitive `zod@3.22.4`) |
| **BLOCKED** | 7 | **3** (`BLK-01` Privy; `BLK-02` Base Sepolia; `BLK-03` 5 AppLocker `_regex.pyd` suites) |
| **Foundry Contracts (`forge test`)** | 91/91 PASS | **91/91 PASS** (89 tests / 91 CSV rows; 1,000 fuzz runs, 128k invariant calls, 100% coverage) |
| **Onchain + Merchant API E2E** | 12/15 PASS | **15/15 PASS** |
| **Playwright Browser E2E + `axe-core`** | 10/11 PASS | **11/11 PASS** (0 WCAG 2.1 AA violations across 8 views) |
| **Backend Pytest + `pip_audit`** | 10/10 PASS (`pip_audit` BLOCKED) | **13/13 PASS + `pip_audit` PASS (`No known vulnerabilities found`)** |
