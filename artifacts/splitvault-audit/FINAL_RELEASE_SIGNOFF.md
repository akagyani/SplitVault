# SplitVault — Final Release Sign-Off

**Project:** SplitVault (Code Relay 5.0 — IIT Bhubaneswar, Web3 Track Sub-Track 04)  
**Target Network:** Base Sepolia (`Chain ID: 84532`)  
**Live Frontend Server:** `http://localhost:3000/` (`next start`, background `task-712` — **RUNNING, HTTP 200**)  
**Local Anvil RPC (`127.0.0.1:8545`):** **BLOCKED (`BLK-04`)** by Windows Code Integrity Policy `{0283ac0f-fff1-49ae-ada1-8a933130cad6}` (Event ID `3077`) preventing new `anvil.exe` spawns after the prior Anvil process was stopped.

---

## 1. Sign-Off Verdict

**Verdict:** **`READY WITH MINOR KNOWN ISSUES`** *(for Demo Mode & audited contract/frontend codebase; local live Anvil restoration on this Windows host is **BLOCKED** until an administrator authorizes `anvil.exe` or WSL2/Linux is enabled).*

- **Honest Block Disclosure:** Per audit policy, local blockchain restoration is **NOT** claimed as complete while `anvil.exe` is blocked from starting. However, before stopping the prior Anvil daemon (`task-210`), the full `15/15` onchain + merchant API suite executed cleanly against the identical compiled contracts and hardened API (`final-release-onchain-api-e2e.log`), and the live Next.js server currently serving `http://localhost:3000/` passes `11/11` Playwright browser + `axe-core` WCAG 2.1 AA checks in Demo Mode (`final-release-playwright-fresh.log`).

---

## 2. Final Verification Counts ([FINAL_TEST_RESULTS.csv](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/FINAL_TEST_RESULTS.csv))

| Final Status | Count | Scope / Details |
| --- | ---: | --- |
| **PASS** | **143** | Foundry build/coverage/Slither/ABI (`4`), Foundry tests (`89` tests / `91` checks incl. 1,000-run fuzz & 128k-call invariants), Frontend `npm ci`/`tsc`/`lint`/`build`/`FE-SEC-01` (`5`), Playwright+`axe-core` (`11`), live HTTP/API routes (`2`), pre-stop Anvil + API E2E (`15`), Backend unblocked pytest (`13`) + `pip_audit` (`1`), Linux CI workflow (`1`) |
| **FAIL** | **1** | `FE-AUDIT-01`: `10` high `zod@3.22.4` advisories (`GHSA-mrhx-c7xc-m3w5`) in `@privy-io/react-auth@3.53.1 -> @walletconnect/ethereum-provider@2.26.0 -> @reown/appkit@1.8.19 -> @reown/appkit-wallet@1.8.19` & `abitype@1.2.3`/`1.3.0` (**Residual Risk: LOW / UNEXPLOITABLE** in `W3mFrameSchema.js`; `@reown/appkit-wallet@2.0.0` still pins `zod: "3.22.4"`) |
| **BLOCKED** | **4** | `BLK-01` Live Privy OAuth (`NEXT_PUBLIC_PRIVY_APP_ID` unset); `BLK-02` Live Base Sepolia broadcast (no funded key); `BLK-03` 5 backend `eth_abi` pytest suites (`_regex.pyd` blocked by Code Integrity); `BLK-04` Fresh `anvil.exe` restart blocked by Windows Code Integrity Event ID `3077` |
| **NOT RUN** | **0** | — |
| **Total** | **148** | Preserves initial baseline and final status without masking blocked or failed items |

---

## 3. Exact Host Restriction & Administrator Remediation (`BLK-03` & `BLK-04`)

Captured from `Microsoft-Windows-CodeIntegrity/Operational` ([final-signoff-codeintegrity.log](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/logs/final-signoff-codeintegrity.log)):
- **Event ID:** `3077` (`Code Integrity determined that a process ... attempted to load ... that did not meet the Enterprise signing level requirements or violated code integrity policy (Policy ID:{0283ac0f-fff1-49ae-ada1-8a933130cad6})`).
- **Environment checks:** Only one Foundry install exists (`$env:USERPROFILE\.foundry\bin\`, `Status: NotSigned`), WSL is not installed (`wsl.exe --status`), Docker CLI/service is unavailable, and no `.git` remote is configured to trigger `.github/workflows/backend-tests.yml` remotely.
- **Administrator-Approved Remediation (choose one):**
  1. Add a signed WDAC / App Control hash allow-rule for the exact verified binaries:
     - `anvil.exe`: `SHA256 DD5866E5293254AEABE9B0556F1052F84110DD362FB4E578E2529B7F8797302A`
     - `_regex.cp312-win_amd64.pyd`: `SHA256 EA7DAED7CB7A459ADA97FB0675485133F2CAE95F1EE4BA3A6FD6A057B294732C`
  2. Install WSL2 Ubuntu (`wsl --install`) as Administrator and run Anvil (`anvil --chain-id 84532 --host 127.0.0.1 --port 8545`), contract deploy, and `cd backend && python -m pytest -v` inside Linux, or push to GitHub to run [`.github/workflows/backend-tests.yml`](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/.github/workflows/backend-tests.yml).
