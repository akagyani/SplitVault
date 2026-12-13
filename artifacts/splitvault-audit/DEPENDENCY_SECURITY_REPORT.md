# Dependency & Secret Security Report

## 1. Frontend npm Audit (`SplitVault/frontend/`)
- **Initial Baseline (`npm.cmd audit --json`):** **16 vulnerabilities (1 moderate, 15 high)**.
- **Remediation Applied:**
  1. Removed unused `@stripe/stripe-js` (`^1.54.2`) from `SplitVault/frontend/package.json`.
  2. Upgraded `@privy-io/react-auth` (`3.52.2 -> 3.53.1`) and `viem` (`2.58.10 -> 2.58.13`).
  3. Added semver-minor `"overrides"` in `package.json`: `"postcss": "^8.5.35"` and `"ws": "^8.23.2"`.
  4. Regenerated `package-lock.json` via `npm.cmd install`.
- **Post-Remediation (`npm.cmd audit` & `npm.cmd audit --omit=dev`):** **10 high** (`final-release-npm-audit.log`, `final-release-npm-audit-prod.log`) — resolved 6 advisories: all 4 `postcss <=8.5.22` advisories in `next`, `ws <8.23.0` DoS advisory, and `viem` transitive chain (`next`, `postcss`, `viem`, `ws`, and `@stripe/stripe-js` are now at `0` vulnerabilities).
  - **Complete `zod` Dependency Chain (`GHSA-mrhx-c7xc-m3w5` on `zod <4.6.6`, CVSS 7.5 CWE-770):** Traced via `npm ls zod` & `npm audit`: `@privy-io/react-auth@3.53.1 -> @walletconnect/ethereum-provider@2.26.0 -> @reown/appkit@1.8.19 -> @reown/appkit-wallet@1.8.19 -> zod@3.22.4` (plus `@reown/appkit-controllers`, `@reown/appkit-pay`, `@reown/appkit-scaffold-ui`, `@reown/appkit-ui`, `@reown/appkit-utils`, and `abitype@1.2.3`/`1.3.0`).
  - **Vulnerable Functionality & Exploitability Assessment (**LOW / UNEXPLOITABLE**):** `GHSA-mrhx-c7xc-m3w5` allows memory exhaustion when validating untrusted oversized constrained collections. Inspected `@reown/appkit-wallet/dist/esm/src/W3mFrameSchema.js`: `@reown/appkit-wallet` uses `zod` solely to validate internal Reown Web3Modal embedded social frame RPC payloads (`W3mFrameSchema`), which SplitVault never invokes (`LiveWeb3Provider.tsx` configures `loginMethods: ["email", "google"]` and `showWalletLoginFirst: false`, and Demo Mode does not mount `LiveWeb3Provider`), and inspected schemas do not accept user-controlled constrained collection bounds. Upgrading `zod` `3.22.4 -> 4.x` breaks `@reown/appkit-wallet` (`^3.22.4` API incompatibility), and `npm audit fix --force` proposes downgrading `@privy-io/react-auth` to `2.19.2` (breaking Privy v3 `SmartWalletsProvider`). Kept without breaking Privy and flagged for upstream `@reown`/`@privy-io` updates.

## 2. Python / Backend Dependency Audit (`backend/`) — RESOLVED (`PASS`)
- **Environment:** Isolated Python 3.12.10 virtual environment (`backend/.venv`), upgraded `pip` to `26.3.1`, `pytest` `8.4.2 -> 9.2.0`, and `pytest-asyncio` `-> 1.5.0` (updated `backend/pyproject.toml` to `"pytest>=9.0.3,<10.0.0"` and `"pytest-asyncio>=0.24.0,<2.0.0"`).
- **Command:** `backend\.venv\Scripts\python.exe -m pip_audit --cache-dir "%TEMP%\pip_audit_cache_312"` (`final-release-pip-audit.log`)
- **Result (`PY-AUDIT-01` — `PASS`):** **`No known vulnerabilities found`** across all runtime and dev dependencies (`fastapi`, `uvicorn`, `pydantic`, `pydantic-settings`, `sqlalchemy`, `asyncpg`, `alembic`, `web3`, `eth-account`, `PyJWT`, `httpx`, `structlog`, `pytest 9.2.0`).
- **Backend Test Verification & Blocker Details:**
  - Unblocked suites (`tests/test_auth.py`, `tests/test_repositories.py`, `tests/test_security_and_schemas.py`) executed with `pytest 9.2.0` -> **`13 passed, 1 warning in 3.59s`** (`final-release-backend-pytest.log`).
  - Full suite attempt (`final-release-backend-pytest-all.log`) hit **`5 errors during collection in 4.73s`**: `test_api.py`, `test_base_sepolia_integration.py`, `test_blockchain.py`, `test_e2e_workflows.py`, `test_indexer_and_merchant.py` remain **`BLOCKED`** on this Windows host because Windows Application Control blocks `_regex.pyd` (`parsimonious -> eth_abi -> eth_account/web3`), and neither WSL (`wsl --status` not installed) nor a running Docker daemon is available locally. Run in Linux/CI via `cd backend && python -m pytest -v`.

## 3. Secret Scanning, Git History & `.gitignore` Remediation (`PASS`)
- **Removed Exposed File:** Deleted `backend/env.env` (confirmed `Test-Path backend\env.env == False`; previously held populated `DATABASE_URL`, `DATABASE_DIRECT_URL`, `DEMO_MERCHANT_PRIVATE_KEY`, `INTERNAL_SERVICE_KEY`, and `CRON_SECRET`).
- **Gitignore & Git History Check:** Added `env.env` to both `backend/.gitignore` and `SplitVault/.gitignore` (alongside `.env`, `.env.*`, `!.env.example`). Confirmed this workspace is an extracted ZIP archive (`Test-Path .git == False`); if an upstream Git repository exists on GitHub with prior commits containing `backend/env.env` or `SplitVault/frontend/.env.local`, rewrite mirror history with `git filter-repo --invert-paths --path backend/env.env --path SplitVault/frontend/.env.local` after rotating all credentials.
- **Frontend `.env.local` Cleanup:** Scrubbed real `FASTAPI_INTERNAL_URL` and `INTERNAL_SERVICE_KEY` from `SplitVault/frontend/.env.local`; replaced with safe local Anvil addresses (`127.0.0.1:8545`) and public Foundry/Anvil Account #1 test merchant key only (`NEXT_PUBLIC_PRIVY_APP_ID=` empty).
- **Source & Build Scan:** Verified `0` hardcoded secrets or private keys in `SplitVault/contracts/src/`, `SplitVault/frontend/src/`, `backend/app/`, and compiled client chunks.
- **Credential Rotation Checklist (Owner External Action Required):**
  1. Rotate Supabase PostgreSQL database password (`DATABASE_URL` / `DATABASE_DIRECT_URL`) in Supabase Dashboard.
  2. Regenerate `INTERNAL_SERVICE_KEY` (`openssl rand -hex 32`) in Render & Vercel.
  3. Regenerate `CRON_SECRET` (`openssl rand -hex 32`) in Render.
  4. Retire/sweep the previous throwaway `DEMO_MERCHANT_PRIVATE_KEY` wallet if ever funded on Base Sepolia.
  5. Re-configure `FASTAPI_INTERNAL_URL` and `NEXT_PUBLIC_PRIVY_APP_ID` solely in deployment secret managers (Vercel/Render), never in committed files.
