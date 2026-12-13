# Environment & Repository Summary

**Audit Date:** 2026-12-12 (IST)  
**Target Workspace:** `c:\Users\Drishaant Sarkar\Downloads\SplitVault-main\SplitVault-main`  
**Audit Output Directory:** `artifacts/splitvault-audit/`  

## 1. Git & Workspace Baseline
- **Git Status:** Workspace is an extracted archive (`SplitVault-main`), **not** an initialized `.git` repository (`fatal: not a git repository`). No local Git history exists.
- **Top-Level Components:**
  - `SplitVault/contracts/` — Foundry workspace (`solc 0.8.24`, OpenZeppelin Contracts `v5.7.0`, `forge-std`)
  - `SplitVault/frontend/` — Next.js `15.5.29` (App Router, Turbopack), React `19.1.0`, TypeScript `5`, Tailwind CSS `4`, `viem 2.58.13`, `@privy-io/react-auth 3.53.1`
  - `backend/` — FastAPI, SQLAlchemy (async), Alembic, `web3.py` (with isolated Python 3.12 venv at `backend/.venv`, gitignored)

## 2. Installed Tools & Runtimes
| Tool | Version / Status | Notes |
| --- | --- | --- |
| OS | Windows (PowerShell 5.1) | Host App Control policy blocks `_regex.pyd` (`eth-abi`), `cast.exe`, `pip.exe` |
| Node.js / npm | `v24.21.0` / `11.19.0` | `npm.cmd` / `npx.cmd` used |
| Foundry (`forge` / `anvil`) | `1.10.1` (`7c15a1d`) | `%USERPROFILE%\.foundry\bin`; Anvil running on `127.0.0.1:8545` (`--chain-id 84532`) |
| Slither | `0.11.6` | Python 3.14.8 |
| Playwright | `1.66.0` + `@axe-core/playwright` | Headless Chromium (`chromium-1255`) |
| Python | `3.14.8` & `3.12.10` (`backend/.venv`) | `backend/.venv` unblocked `bitarray` & `test_auth.py` + `pip-audit` |

## 3. Environment Configuration (Post-Remediation)
- `backend/env.env`: **DELETED** (and `env.env` added to `backend/.gitignore` & `SplitVault/.gitignore`).
- `backend/.env.example`, `SplitVault/contracts/.env.example`, `SplitVault/frontend/.env.example`: Preserved as placeholder-only templates.
- `SplitVault/frontend/.env.local`: Git-ignored; populated **only** with safe local Anvil endpoints/addresses (`127.0.0.1:8545`) and public Foundry/Anvil Account #1 test merchant key (`0x59c6...690d`). `NEXT_PUBLIC_PRIVY_APP_ID` is blank (browser UI runs in Demo Mode; `/api/demo-merchant/charge` executes real txs against local Anvil).

## 4. Live Local Services (Kept Running)
- **Local Anvil RPC:** `http://127.0.0.1:8545` (Chain ID: `84532`)
- **Next.js Dev Server:** `http://localhost:3000`
- **Local Anvil Contract Addresses:**
  - `DemoUSDC`: `0x5FbDB2315678afecb367f032d93F642f64180aa3`
  - `GroupPoolEscrow`: `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512`
  - `ReversibleTransfer`: `0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0`
  - `RecurringAllowance`: `0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9`
