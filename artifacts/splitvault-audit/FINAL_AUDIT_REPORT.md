# SplitVault — Complete Pre-Submission Audit Report

**Project:** SplitVault  
**Event:** Code Relay 5.0 — IIT Bhubaneswar  
**Track:** Web3 Track — Sub-Track 04: Split, Recurring & Group Payments  
**Target Network:** Base Sepolia (`Chain ID: 84532`)  
**Audit Directory:** `artifacts/splitvault-audit/`  

---

## 1. Executive Summary

SplitVault is a well-engineered Web3 consumer payments prototype consisting of four cohesive Solidity `^0.8.24` contracts (`DemoUSDC`, `GroupPoolEscrow`, `ReversibleTransfer`, `RecurringAllowance`), a Next.js `15.5.29` frontend with `viem` + Privy + interactive Demo Mode, and a companion FastAPI/SQLAlchemy backend (`backend/`).

All remediable findings from the initial audit have now been fixed, tested, and verified against a running local stack (`Anvil` on `127.0.0.1:8545`, Chain ID `84532` + `Next.js` on `http://localhost:3000`):
- **Smart contracts:** `100.00%` line/statement/branch/function coverage, `91/91` Foundry checks passing (including reentrancy, malicious ERC-20, 1,000-run fuzzing, and 128,000-call stateful invariants), `0` Critical/High Slither findings, and `100%` ABI parity across contracts, frontend, and backend.
- **Credential & API remediation:** `backend/env.env` has been removed from the working tree, `env.env` is gitignored, `SplitVault/frontend/.env.local` contains safe local Anvil values only, and `POST /api/demo-merchant/charge` is hardened with `Idempotency-Key` replay protection, per-mandate concurrency locking (`409`), nonce serialization, non-object JSON validation (`400`), and 3-layer rate limiting resilient to `X-Forwarded-For` spoofing (`15/15` onchain + API tests PASS).
- **Frontend, E2E & Accessibility:** `tsc --noEmit`, `eslint`, and `next build` pass with `0` errors; `npm audit` vulnerabilities were reduced from `16` (`1` moderate, `15` high) to `10` high in a single transitive chain (`@privy-io/react-auth@3.53.1 -> @walletconnect/ethereum-provider@2.26.0 -> @reown/appkit@1.8.19 -> @reown/appkit-wallet@1.8.19 -> zod@3.22.4` + `abitype`), confirmed **LOW / UNEXPLOITABLE** in `W3mFrameSchema.js` (`postcss`, `ws`, and `viem` are `0` vulns; unused `@stripe/stripe-js` removed); Playwright browser E2E + `axe-core` passed `11/11` with `0` WCAG 2.1 AA violations across all 8 views.
- **Python Backend (`PY-AUDIT-01` PASS) & Remaining Blockers:** `backend/pyproject.toml` was updated to `"pytest>=9.0.3,<10.0.0"`, `backend/.venv` was upgraded to `pytest 9.2.0` + `pytest-asyncio 1.5.0`, `pip_audit` returned **`No known vulnerabilities found`** (`PY-AUDIT-01` PASS), and `tests/test_auth.py`, `tests/test_repositories.py`, `tests/test_security_and_schemas.py` passed `13/13` in Python 3.12 (`3.59s`). Live Privy OAuth/Email login (`NEXT_PUBLIC_PRIVY_APP_ID` unset), live Base Sepolia funded deployment (no testnet private key), and the remaining 5 `eth_abi`/`web3` backend pytest suites (`_regex.pyd` blocked by host Windows App Control; WSL not installed and Docker daemon stopped) remain `BLOCKED`.

**Submission Readiness Verdict:** **READY WITH MINOR KNOWN ISSUES** *(ready for Code Relay 5.0 local/demo submission; rotate credentials previously exposed in `backend/env.env` on Supabase/Render/Vercel before public deployment; not ready for real-value mainnet).*

---

## 2. Repository & Environment

- **Archive State:** Extracted archive (`SplitVault-main`), no `.git` history present.
- **Runtimes & Tools Verified:** Node.js `v24.21.0`, npm `11.19.0`, Foundry `forge` & `anvil` `1.10.1` (`7c15a1d`), Slither `0.11.6`, Playwright `1.66.0` + `@axe-core/playwright`, Python `3.14.8` & `3.12.10` (`backend/.venv`).
- **Running Services (Kept Alive):**
  - Local Anvil RPC (`chainId: 84532`): `http://127.0.0.1:8545`
  - Next.js Dev Server: `http://localhost:3000`
- See [environment-summary.md](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/environment-summary.md).

---

## 3. Test Statistics

Full per-test breakdown is recorded in [TEST_RESULTS.csv](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/TEST_RESULTS.csv) (**143 individual test rows**).

| Metric | Initial Baseline | Final Post-Remediation |
| --- | ---: | ---: |
| **Total Individual Tests Tracked** | **143** | **143** |
| **PASS** | 130 | **139** |
| **FAIL** | 6 | **1** (`FE-AUDIT-01` — unexploitable transitive `zod@3.22.4`) |
| **BLOCKED** | 7 | **3** (`BLK-01`, `BLK-02`, `BLK-03`) |
| **NOT APPLICABLE / NOT RUN** | 0 | **0** |

---

## 4. Detailed Test Matrix (By Suite)

| Suite / Phase | Tests | Passed | Failed | Blocked | Evidence Log |
| --- | ---: | ---: | ---: | ---: | --- |
| Phase 1: Build, Coverage, Slither, ABI Sync | 4 | 4 | 0 | 0 | [final-release-forge-build.log](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/logs/final-release-forge-build.log), [final-release-slither.log](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/logs/final-release-slither.log), [final-release-abi-check.log](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/logs/final-release-abi-check.log) |
| Phase 2: Foundry Unit, Security, Fuzz (1,000 runs) & Invariant (128k calls) | 91 | 91 | 0 | 0 | [final-release-forge-test.log](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/logs/final-release-forge-test.log) |
| Phase 3 & 8: Frontend Static, Build, npm audit, Secret Scan | 5 | 4 | 1 | 0 | [final-release-build.log](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/logs/final-release-build.log), [final-release-npm-audit.log](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/logs/final-release-npm-audit.log) |
| Phase 4, 5 & 6: Anvil Onchain Journeys & `/api/demo-merchant/charge` | 15 | 15 | 0 | 0 | [final-release-onchain-api-e2e.log](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/logs/final-release-onchain-api-e2e.log) |
| Phase 6, 7 & 9: Playwright Browser E2E, Responsive, Runtime, `axe-core` | 11 | 11 | 0 | 0 | [final-release-playwright-e2e.log](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/logs/final-release-playwright-e2e.log) |
| Phase 5 & 8: Backend Pytest (`test_auth`, `test_repositories`, `test_security`) & `pip-audit` | 14 | 14 | 0 | 0 | [final-release-backend-pytest.log](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/logs/final-release-backend-pytest.log), [final-release-pip-audit.log](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/logs/final-release-pip-audit.log) |
| External / Host Policy Blocked Cases | 3 | 0 | 0 | 3 | [final-release-backend-pytest-all.log](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/logs/final-release-backend-pytest-all.log), [TEST_RESULTS.csv](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/TEST_RESULTS.csv) |

---

## 5. Smart Contract Security

- `100.00%` line/statement/branch/function coverage (`168/168` lines, `58/58` branches). Max runtime size: `GroupPoolEscrow` (`4,683 B`).
- `SplitVaultAudit.t.sol` proves reentrancy protection (`ReentrantMockUSDC`), non-standard token rejection (`FalseReturnToken`), and conservation invariants across `128,000` stateful calls.
- Design notes: `GroupPoolEscrow.expectedParticipants` is informational only; overshoot contributions go in full to `vendor`; `DemoUSDC.mintTo` is testnet-only.
- See [CONTRACT_SECURITY_REPORT.md](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/CONTRACT_SECURITY_REPORT.md).

---

## 6. Frontend & API

- `tsc --noEmit` (`0` errors), `eslint` (`0` errors), `next build --turbopack` (`/` `26.5 kB` / `203 kB` First Load JS; shared `185 kB`; `/api/demo-merchant/charge` dynamic).
- `POST /api/demo-merchant/charge` hardened against concurrent nonce races (`409`), JSON `null`/non-object payloads (`400`), `Idempotency-Key` replay/conflict (`200`/`409`), and spoofed `X-Forwarded-For` rate-limit bypass (`429`).
- See [FRONTEND_REPORT.md](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/FRONTEND_REPORT.md) and [WEB3_INTEGRATION_REPORT.md](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/WEB3_INTEGRATION_REPORT.md).

---

## 7. End-to-End Demonstration

- **On-Chain + API E2E (`15/15 PASS`):** Verified all 3 user journeys on Anvil (`84532`) + live Next.js `/api/demo-merchant/charge`.
- **Browser UI E2E (`11/11 PASS`):** Verified all 3 tabs, modals, receipts, and simulated clock skip in Chromium at `http://localhost:3000`.
- See [E2E_TEST_REPORT.md](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/E2E_TEST_REPORT.md) and `artifacts/splitvault-audit/screenshots/`.

---

## 8. Performance & Accessibility

- **Accessibility (`@axe-core/playwright` WCAG 2.1 AA):** `0` violations across all 8 views; `ArrowRight` tab keyboard navigation and `Escape` modal dismissal verified; `0` horizontal overflow at `1440x900`, `768x1024`, and `390x844`; `0` console/page/network errors.

---

## 9. Issues Fixed

See [FINAL_REMEDIATION_REPORT.md](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/FINAL_REMEDIATION_REPORT.md) and [ISSUES_AND_FIXES.md](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/ISSUES_AND_FIXES.md).

---

## 10. Outstanding Issues & Blockers

1. **[MEDIUM / BLK-01 & BLK-02] Live Privy & Base Sepolia Unverified:** `NEXT_PUBLIC_PRIVY_APP_ID` is unset and no funded Base Sepolia `PRIVATE_KEY` is configured (`BLK-01`, `BLK-02`).
2. **[MEDIUM / BLK-03] 5 Backend Pytest Suites Blocked on Windows Host:** `test_api.py`, `test_base_sepolia_integration.py`, `test_blockchain.py`, `test_e2e_workflows.py`, `test_indexer_and_merchant.py` failed collection (`5 errors in 4.73s`, `final-release-backend-pytest-all.log`) due to host Windows App Control blocking `_regex.pyd` (`parsimonious -> eth_abi`). Run on Linux/CI: `cd backend && python -m pytest -v`.
3. **[LOW / DEP-01] 10 Transitive `zod@3.22.4` Advisories (`FE-AUDIT-01`):** Trace via `@privy-io/react-auth@3.53.1 -> @walletconnect/ethereum-provider@2.26.0 -> @reown/appkit@1.8.19 -> @reown/appkit-wallet@1.8.19 -> zod@3.22.4` (`GHSA-mrhx-c7xc-m3w5`, plus `abitype@1.2.3`/`1.3.0`); inspected `W3mFrameSchema.js` — unused/unexploitable in SplitVault (`loginMethods: ["email", "google"]`, `showWalletLoginFirst: false`).
4. **[RESOLVED / PY-AUDIT-01] Backend Dependency Audit Clean:** Upgraded `backend/pyproject.toml` and `backend/.venv` to `pytest 9.2.0` (`>=9.0.3,<10.0.0`); `pip_audit` reported `No known vulnerabilities found`.
5. **[LOW / SEC-C01] Unauthenticated Demo Merchant Endpoint (`SECURITY_AUDIT.md` C-01):** Intentional for testnet demo; onchain `RecurringAllowance` enforces caps, periods, and revocation.
6. **[EXTERNAL] Credential Rotation:** Rotate Supabase DB password, `INTERNAL_SERVICE_KEY`, `CRON_SECRET`, and throwaway `DEMO_MERCHANT_PRIVATE_KEY` previously present in `backend/env.env` (now deleted from working tree).

---

## 11. Submission Readiness Verdict

**Verdict:** **READY WITH MINOR KNOWN ISSUES**

**Justification:** All smart contract tests (`91/91`, `100%` coverage), frontend static/build checks, onchain + hardened merchant API E2E (`15/15`), and browser + WCAG 2.1 AA accessibility checks (`11/11`, `0` violations) pass against the live local stack (`http://localhost:3000` + Anvil `84532`). Exposed secret files have been purged from the working tree, dependencies have been patched without breaking frameworks, and remaining items are strictly external credentials/host App Control blockers.

---

## 12. Final Recommendation

1. Rotate the credentials that were previously stored in `backend/env.env` on Supabase, Render, and Vercel.
2. For a **Live Base Sepolia** judge demo, deploy via `DeploySplitVault.s.sol --rpc-url base_sepolia --broadcast --verify`, configure `NEXT_PUBLIC_PRIVY_APP_ID` + the 4 `NEXT_PUBLIC_*_ADDRESS` env vars, and verify one real Privy Email/Google login + receipt.
3. For local inspection right now, open `http://localhost:3000` (already running with local Anvil on `127.0.0.1:8545`).
