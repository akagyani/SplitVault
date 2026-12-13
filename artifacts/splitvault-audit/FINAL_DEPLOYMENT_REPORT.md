# SplitVault — Final Local Deployment & Live URL Report

## 1. Running Local Service Status (At Handoff)

| Component | Expected Endpoint | Current Status | Verification Evidence |
| --- | --- | --- | --- |
| **Next.js Frontend (`next start`)** | `http://localhost:3000` | **RUNNING (Kept Alive — `task-712`)** | `GET http://localhost:3000/` -> `HTTP 200`; Playwright E2E `11/11 PASS`; `0` `axe-core` WCAG 2.1 AA violations across all 8 views (`final-release-live-http-api.log`, `final-release-playwright-fresh.log`) |
| **Local Anvil RPC (`anvil.exe`, Chain ID `84532`)** | `http://127.0.0.1:8545` | **BLOCKED on fresh restart (`BLK-04`)** | Prior Anvil daemon (`task-210`) verified `eth_chainId = 0x14a34` (`84532`), bytecode at all 4 addresses, and `15/15` onchain + merchant API E2E (`final-release-onchain-api-e2e.log`). After stopping `task-210` for fresh restart, Windows Code Integrity (`Microsoft-Windows-CodeIntegrity/Operational` Event ID `3077`, Policy ID `{0283ac0f-fff1-49ae-ada1-8a933130cad6}`) blocked launching `anvil.exe` (`SHA256 DD5866E5293254AEABE9B0556F1052F84110DD362FB4E578E2529B7F8797302A`) (`final-release-anvil.log`, `final-signoff-codeintegrity.log`). |
| **Live Base Sepolia / Privy OAuth** | Base Sepolia (`84532`) | **BLOCKED (`BLK-01`, `BLK-02`)** | `NEXT_PUBLIC_PRIVY_APP_ID` unset and no funded testnet `PRIVATE_KEY` configured; UI operates independently in Demo Mode. |

---

## 2. Discovered Next.js App Router Routes & Local URLs

Inspected `SplitVault/frontend/src/app/`:
- `SplitVault/frontend/src/app/page.tsx` -> **`/`**
- `SplitVault/frontend/src/app/api/demo-merchant/charge/route.ts` -> **`/api/demo-merchant/charge`**

Notice that SplitVault implements all three payment pillars (**Group pools**, **Mistake-proof send**, **Recurring & subscriptions**) as interactive dashboard tabs rendered on `/` via client state (`src/app/page.tsx`), rather than separate sub-routes:

| Module / Endpoint | Exact Local URL | HTTP Verification | Browser Verification |
| --- | --- | --- | --- |
| **Main Application (Landing & Dashboard)** | `http://localhost:3000/` | `GET /` -> `200` | `E2E-UI-01`, `E2E-UI-02`, `A11Y-01` (`PASS`) |
| **Group Pools Tab** | `http://localhost:3000/` *(Click "Continue with Email or Google" -> "Group pools" tab)* | `GET /` -> `200` | `A11Y-02`, `E2E-UI-A1`, `E2E-UI-A2` (`PASS`) |
| **Reversible Transfers Tab** | `http://localhost:3000/` *(Click "Mistake-proof send" tab)* | `GET /` -> `200` | `E2E-UI-B1` (`PASS`) |
| **Recurring Allowances Tab** | `http://localhost:3000/` *(Click "Recurring & subscriptions" tab)* | `GET /` -> `200` | `E2E-UI-C1` (`PASS`) |
| **Merchant Charge API Endpoint** | `http://localhost:3000/api/demo-merchant/charge` | `GET` -> `405`; `POST null` -> `400 bad-request`; `POST mandateId=0` -> `400 MandateNotFound`; `POST` w/ Anvil down -> `503 network` | Verified safe plain-English JSON responses (`final-release-live-http-api.log`) |
| **Unknown Route Guard** | `http://localhost:3000/nonexistent-route` | `GET` -> `404` | Clean Next.js `_not-found` handler |

---

## 3. Configured Local Anvil Contract Addresses (`SplitVault/frontend/.env.local`)

Recorded from deterministic Foundry Anvil Account #0 (`0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`) deployment prior to the fresh-restart Windows App Control block (`final-release-onchain-api-e2e.log`):
- `NEXT_PUBLIC_DEMO_USDC_ADDRESS=0x5FbDB2315678afecb367f032d93F642f64180aa3`
- `NEXT_PUBLIC_GROUP_POOL_ADDRESS=0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512`
- `NEXT_PUBLIC_REVERSIBLE_TRANSFER_ADDRESS=0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0`
- `NEXT_PUBLIC_RECURRING_ALLOWANCE_ADDRESS=0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9`
- `NEXT_PUBLIC_DEMO_MERCHANT_ADDRESS=0x70997970C51812dc3A010C7d01b50e0d17dc79C8` *(public Anvil Account #1)*

---

## 4. Exact Restart / Local Blockchain Recovery Commands

If `anvil.exe` is whitelisted in Windows Application Control or run inside Linux/WSL:
```powershell
# Terminal 1: Start Anvil on Base Sepolia Chain ID
anvil --chain-id 84532 --host 127.0.0.1 --port 8545

# Terminal 2: Deploy fresh contracts to local Anvil
cd SplitVault\contracts
forge script script/DeploySplitVault.s.sol:DeploySplitVault --rpc-url http://127.0.0.1:8545 --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 --broadcast

# Terminal 3 (already running on port 3000 via next start): Restart frontend if needed
cd SplitVault\frontend
npm run start
```
