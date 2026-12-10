# SplitVault — Backend Audit & Dependency Mapping

**Network:** Base Sepolia (`chainId: 84532`)  
**Scope:** Complete inspection of `SplitVault/contracts/` and `SplitVault/frontend/` under the **Frontend Freeze** rule (no UI, hook signature, type, or Demo Mode changes).

---

## 1. Executive Summary

SplitVault is currently a **client-heavy Web3 application** backed by four Solidity `^0.8.24` contracts on Base Sepolia and a single Next.js API route (`POST /api/demo-merchant/charge`). All on-chain reads and writes execute directly from the browser via `VaultClient` (`viem`) and `@privy-io/react-auth` (with `SmartWalletsProvider` for ERC-4337 gasless batching). When environment variables are unset, `Web3Provider` swaps in `DemoBridge` + `DemoEngine` for an in-memory simulation.

While the smart contracts and client-side `VaultClient` are cleanly engineered, **there is no persistent backend, no event indexer, no server-side auth verification, and no automated execution layer**. Everything beyond raw contract storage lives in browser memory, `window.localStorage`, or direct client-to-RPC polling.

---

## 2. Frontend-to-Backend Dependency Matrix

> **Note on interfaces:** All UI tabs call `useSplitVault()` (`SplitVault/frontend/src/hooks/useSplitVault.ts`), which delegates to `VaultBackend` (`VaultClient` in live mode; `DemoEngine` in demo mode).

### A. `DemoUSDC` (`SplitVault/contracts/src/DemoUSDC.sol`)

| Operation | Frontend Function (`useSplitVault` / `VaultBackend`) | Expected Parameters | Expected Return Type | Contract & Method Called | Required Wallet Permissions | Required Tx Sequence | Required Events | Needs Server API? | Needs Persistence? | Current Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Faucet** | `claimDemoFaucet()` → `claimFaucet()` | None | `Promise<TxResult>` | `DemoUSDC.faucet()` | Signed-in user wallet (`msg.sender`); 60s per-address cooldown | 1. `eth_call` preflight<br>2. Send `faucet()`<br>3. Wait receipt | `FaucetClaimed(account, amount, claimedAt, nextClaimAt)` | Optional (only if rate-limiting by user/IP or sponsoring gas without Privy) | Optional (audit/analytics) | **Implemented** (client-direct) |
| **Faucet Cooldown** | `refreshBalance()` → `getFaucetAvailableAt()` | None | `Promise<number>` (Unix seconds; `0` = now) | `DemoUSDC.faucetAvailableAt(address)` | Public read | 1. `readContract` | None | No | No | **Implemented** (polled every 20s) |
| **Balance Retrieval** | `refreshBalance()` → `getBalance()` | None | `Promise<bigint>` (6 decimals) | `DemoUSDC.balanceOf(address)` | Public read | 1. `readContract` | None (or `Transfer` for indexing) | No (optional via indexer) | No | **Implemented** (polled every 20s) |
| **Token Approval** | Internal `VaultClient.approveCall(spender, amount)` | `spender: Address`, `amount: bigint` | `Call` (`{ to, data }`) | `DemoUSDC.approve(spender, amount)` | Token owner (`msg.sender`) | Batched with action on Smart Wallet; sequential tx #1 on EOA | `Approval(owner, spender, value)` | No | No | **Implemented** (auto-prepended in `contributeToPool`, `initiateTransfer`, `createMandate`) |

---

### B. `GroupPoolEscrow` (`SplitVault/contracts/src/GroupPoolEscrow.sol`)

| Operation | Frontend Function (`useSplitVault` / `VaultBackend`) | Expected Parameters | Expected Return Type | Contract & Method Called | Required Wallet Permissions | Required Tx Sequence | Required Events | Needs Server API? | Needs Persistence? | Current Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Create Pool** | `createPool(input)` | `CreatePoolInput`: `{ title, vendor, targetAmount, expectedParticipants, durationSeconds }` | `Promise<TxResult<{ poolId: bigint }>>` | `GroupPoolEscrow.createPool(...)` | Any signed-in wallet (`msg.sender` becomes `creator`) | 1. `eth_call` preflight<br>2. Send `createPool`<br>3. Parse `PoolCreated` | `PoolCreated(poolId, creator, vendor, title, targetAmount, expectedParticipants, deadline)` | No (optional metadata/index sync) | **Yes** (indexed pool catalog, creator/vendor queries) | **Implemented** (client-direct) |
| **Contribute** | `contributeToPool(poolId, amount)` | `poolId: bigint`, `amount: bigint` | `Promise<TxResult>` | `DemoUSDC.approve` (if allowance `< amount`) + `GroupPoolEscrow.contribute(poolId, amount)` | Any wallet with USDC balance & allowance | 1. Balance check<br>2. Allowance check<br>3. Preflight (`approvalPending`)<br>4. Batched/seq `[approve?, contribute]` | `Contributed(...)`, plus `PoolSettled(...)` if `newTotal >= targetAmount` | No | **Yes** (contribution history, settlement proof) | **Implemented** (client-direct) |
| **Claim Refund** | `claimPoolRefund(poolId)` | `poolId: bigint` | `Promise<TxResult>` | `GroupPoolEscrow.claimRefund(poolId)` | Contributor with `contributions[poolId][msg.sender] > 0` after cancel/deadline | 1. Preflight<br>2. Send `claimRefund`<br>3. Parse `RefundClaimed` | `RefundClaimed(poolId, contributor, amount, totalRefunded, claimedAt)` | No | **Yes** (refund status & receipt) | **Implemented** (client-direct) |
| **Cancel Pool** | `cancelPool(poolId)` | `poolId: bigint` | `Promise<TxResult>` | `GroupPoolEscrow.cancelPool(poolId)` | `msg.sender == pool.creator`, unsettled, uncancelled | 1. Preflight<br>2. Send `cancelPool`<br>3. Parse `PoolCancelled` | `PoolCancelled(poolId, creator, totalDeposited, participantCount, cancelledAt)` | No | **Yes** (pool status update) | **Implemented** (client-direct) |
| **Fetch Pools** | `fetchPools()` | None | `Promise<PoolView[]>` | `poolCount()` + `getPool(id)` (latest 50) | Public read | `poolCount()` then `N` batched `getPool` calls | Indexed `PoolCreated`, `Contributed`, `PoolSettled`, `PoolCancelled` | **Yes** (for scalable indexed reads, filtering, >50 pools) | **Yes** | **Implemented via N+1 RPC loop** (capped at latest 50) |
| **Fetch Individual Contributions** | Inside `fetchPools()` | `poolId: bigint`, `user: Address` | `bigint` (mapped to `PoolView.myContribution`) | `GroupPoolEscrow.contributions(poolId, user)` | Public read | 1 `readContract` per pool in `fetchPools()` | `Contributed`, `RefundClaimed` | **Yes** (via indexed read API) | **Yes** | **Implemented via N+1 RPC loop** |

---

### C. `ReversibleTransfer` (`SplitVault/contracts/src/ReversibleTransfer.sol`)

| Operation | Frontend Function (`useSplitVault` / `VaultBackend`) | Expected Parameters | Expected Return Type | Contract & Method Called | Required Wallet Permissions | Required Tx Sequence | Required Events | Needs Server API? | Needs Persistence? | Current Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Initiate Transfer** | `initiateReversibleTransfer(input)` → `initiateTransfer(input)` | `InitiateTransferInput`: `{ recipient, amount, undoWindowSeconds?, note? }` | `Promise<TxResult<{ transferId: bigint }>>` | `DemoUSDC.approve` (if needed) + `ReversibleTransfer.initiateTransfer(...)` | Sender wallet (`msg.sender`) with USDC balance | 1. Balance & allowance check<br>2. Preflight<br>3. Batched/seq `[approve?, initiateTransfer]` | `TransferInitiated(transferId, sender, recipient, amount, note, createdAt, unlockTime)` | No | **Yes** (sender/recipient indexing, auto-finalize scheduling) | **Implemented** (client-direct) |
| **Cancel Transfer** | `cancelReversibleTransfer(transferId)` → `cancelTransfer(transferId)` | `transferId: bigint` | `Promise<TxResult>` | `ReversibleTransfer.cancelTransfer(transferId)` | `msg.sender == t.sender`, `Pending`, `now < unlockTime` | 1. Preflight<br>2. Send `cancelTransfer`<br>3. Parse `TransferCancelled` | `TransferCancelled(transferId, sender, recipient, amount, cancelledAt)` | No | **Yes** | **Implemented** (client-direct) |
| **Finalize Transfer** | `finalizeReversibleTransfer(transferId)` → `finalizeTransfer(transferId)` | `transferId: bigint` | `Promise<TxResult>` | `ReversibleTransfer.finalizeTransfer(transferId)` | Permissionless (`anyone` after `block.timestamp >= unlockTime`) | 1. Preflight<br>2. Send `finalizeTransfer`<br>3. Parse `TransferFinalized` | `TransferFinalized(..., finalizedEarly: false, ...)` | **Yes** (background relayer/keeper to auto-finalize expired windows) | **Yes** | **Manual client call only** (no keeper/relayer) |
| **Immediate Confirmation** | `confirmTransferImmediate(transferId)` → `confirmTransferNow(transferId)` | `transferId: bigint` | `Promise<TxResult>` | `ReversibleTransfer.confirmImmediate(transferId)` | `msg.sender == t.sender`, `Pending` | 1. Preflight<br>2. Send `confirmImmediate`<br>3. Parse `TransferFinalized` | `TransferFinalized(..., finalizedEarly: true, ...)` | No | **Yes** | **Implemented** (client-direct) |
| **Fetch Outgoing & Incoming Transfers** | `fetchTransfers()` | None | `Promise<TransferView[]>` | `transferCount()` + `getTransfer(1..200)` | Public read | Scans latest 200 transfers via RPC, filters client-side for `sender == me \|\| recipient == me`, slices to 50 | `TransferInitiated`, `TransferCancelled`, `TransferFinalized` | **Yes** (indexed query by `sender` / `recipient`) | **Yes** | **Implemented via 200-item RPC scan** (breaks past 200 global transfers) |

---

### D. `RecurringAllowance` (`SplitVault/contracts/src/RecurringAllowance.sol`)

| Operation | Frontend Function (`useSplitVault` / `VaultBackend`) | Expected Parameters | Expected Return Type | Contract & Method Called | Required Wallet Permissions | Required Tx Sequence | Required Events | Needs Server API? | Needs Persistence? | Current Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Create Mandate** | `createRecurringMandate(input)` → `createMandate(input)` | `CreateMandateInput`: `{ payee, label, maxAmountPerPeriod, periodSeconds, periodsToCover? }` | `Promise<TxResult<{ mandateId: bigint }>>` | `DemoUSDC.approve(recurring, currentAllowance + maxAmount * periods)` + `RecurringAllowance.createMandate(...)` | Payer wallet (`msg.sender`) | 1. Preflight `createMandate`<br>2. Read current allowance<br>3. Batched/seq `[approve, createMandate]` | `MandateCreated(mandateId, payer, payee, label, maxAmountPerPeriod, periodSeconds, createdAt)` | No | **Yes** (mandate registry, recurring billing schedule) | **Implemented** (client-direct) |
| **Execute Charge (Payee)** | `executeMandateCharge(mandateId, amount)` → `chargeMandate(mandateId, amount)` | `mandateId: bigint`, `amount: bigint` | `Promise<TxResult>` | `RecurringAllowance.executeCharge(mandateId, amount)` | `msg.sender == m.payee`, `active`, `now >= nextChargeAt` | 1. Preflight<br>2. Send `executeCharge`<br>3. Parse `MandateCharged` | `MandateCharged(mandateId, payer, payee, amount, totalCharged, chargedAt, nextChargeAt)` | **Yes** (automated merchant billing cron/webhook) | **Yes** (charge history & next-charge state) | **Implemented** (manual payee-only client call; no automated scheduler) |
| **Simulate Merchant Charge** | `simulateMerchantCharge(mandateId, amount)` | `mandateId: bigint`, `amount: bigint` | `Promise<TxResult>` | `RecurringAllowance.executeCharge(mandateId, amount)` | If user is payee: client wallet. Otherwise: `DEMO_MERCHANT_PRIVATE_KEY` server wallet | 1. Client reads `getMandate`<br>2. `POST /api/demo-merchant/charge`<br>3. Server simulates & sends tx | `MandateCharged(...)` | **Yes** (exists at `app/api/demo-merchant/charge/route.ts`) | **Yes** (charge audit log, persistent rate limit) | **Partially implemented** (in-memory rate limit, unauthenticated caller) |
| **Revoke Mandate** | `revokeRecurringMandate(mandateId)` → `revokeMandate(mandateId)` | `mandateId: bigint` | `Promise<TxResult>` | `RecurringAllowance.revokeMandate(mandateId)` | `msg.sender == m.payer`, `active` | 1. Preflight<br>2. Send `revokeMandate`<br>3. Parse `MandateRevoked` | `MandateRevoked(mandateId, payer, payee, totalCharged, revokedAt)` | No | **Yes** (cancel scheduled charges) | **Implemented** (client-direct) |
| **Fetch Mandates** | `fetchMandates()` | None | `Promise<MandateView[]>` | `mandateCount()` + `getMandate(1..200)` | Public read | Scans latest 200 mandates via RPC, filters client-side for `payer == me \|\| payee == me`, slices to 50 | `MandateCreated`, `MandateCharged`, `MandateRevoked` | **Yes** (indexed query by `payer` / `payee`) | **Yes** | **Implemented via 200-item RPC scan** |

---

### E. Supporting Functionality

| Capability | Current Mechanism & Files | Current Status & Dependencies | Needs Server API / Persistence? |
| :--- | :--- | :--- | :--- |
| **Transaction Receipts** | `useReceipts.tsx` (`ReceiptsProvider`), `lib/receipts.ts` | Stored in `window.localStorage` (`splitvault:receipts:v1:<address>`, max 100 items) in live mode; in-memory in demo mode. Derived fallback receipts lack exact `txHash` if action was taken on another device. | **Yes** — DB persistence + indexed event-to-txHash mapping so receipts survive devices/browsers. |
| **Event Retrieval** | `VaultClient` parses logs **only** from the immediate `TransactionReceipt` of a user's own write. Historical events are never queried. | **Missing** — no `eth_getLogs` / indexer pipeline. | **Yes** — Background event indexer polling Base Sepolia logs. |
| **Merchant Charging API** | `SplitVault/frontend/src/app/api/demo-merchant/charge/route.ts` | Exists. Uses `DEMO_MERCHANT_PRIVATE_KEY`, in-memory `Map` rate limiter (12 req/min per `x-forwarded-for`), no Privy auth check. | **Yes** — Needs DB-backed rate limiting, optional Privy auth verification, and persistent charge logs. |
| **Authentication** | `LiveWeb3Provider.tsx` (`PrivyProvider`, Email + Google) | Client-only Privy session. Backend does not verify Privy JWTs (`privy-token`). | **Yes** — Server-side Privy JWT verification (`@privy-io/server-auth` or JWKS) for any user-scoped APIs. |
| **Wallet Identification** | `LiveWeb3Provider.tsx` (`smartClient?.account?.address` or `embeddedAddress` after 4s grace) | Client-only; `directory.ts` hardcodes demo names (`DEMO_DIRECTORY`, `JUDGE_TEST_ADDRESS`). | **Yes** — User-to-wallet mapping in DB + optional address book / display labels. |
| **Demo Mode** | `Web3Provider.tsx` (`DemoBridge`) + `demoEngine.ts` (`DemoEngine`) | **Intentional simulation** when `NEXT_PUBLIC_PRIVY_APP_ID` or contract addresses are unset. Must remain intact and untouched. | **No** (intentionally local/in-memory). |

---

## 3. Backend Gaps Analysis (Actual Gaps vs. Intentional Demo Behavior)

### Intentional Demo-Mode Behavior (Do NOT Change)
- `DemoEngine` (`lib/demoEngine.ts`) in-memory `Map`s for pools, transfers, mandates, and `clockOffset` fast-forwarding.
- `ReceiptsProvider` keeping Demo Mode receipts in React state only (resets on reload).
- `DEMO_DIRECTORY` (`lib/directory.ts`) friendly labels (`Alice`, `Bob`, `Dia`, `Spice Table Restaurant`, `FitClub Gym`) and `JUDGE_TEST_ADDRESS`.

### Actual Production Backend Gaps

1. **Browser-Only State (`localStorage`) for Receipts:**
   - `ReceiptsProvider` (`hooks/useReceipts.tsx`) persists up to 100 `Receipt` objects in `window.localStorage` keyed by wallet address. Clearing browser data or switching devices loses all exact `txHash` links for historical actions.
2. **In-Memory Server State (Rate Limiter):**
   - `app/api/demo-merchant/charge/route.ts` stores rate-limit timestamps in a module-level `Map<string, number[]>`. In serverless/multi-instance deployments (e.g., Vercel), each cold start or instance has a separate map, making rate limiting ineffective.
3. **Unscalable Direct RPC Scanning (`SCAN_LIMIT = 200`):**
   - `VaultClient.fetchPools()` issues `1 + 2 * 50 = 101` RPC calls (batched) per poll (every 12s via `useAutoList`).
   - `VaultClient.fetchTransfers()` and `fetchMandates()` scan only the **latest 200** global records (`1 + 200` RPC calls each) and filter client-side. Once global protocol usage exceeds 200 transfers or mandates, older active items for a user silently disappear from the UI.
4. **Missing Database Persistence:**
   - No relational store for pools, contributions, transfers, mandates, charges, users, or transaction receipts.
5. **Missing Event Indexing:**
   - No background worker listening to `PoolCreated`, `Contributed`, `PoolSettled`, `PoolCancelled`, `RefundClaimed`, `TransferInitiated`, `TransferCancelled`, `TransferFinalized`, `MandateCreated`, `MandateCharged`, `MandateRevoked`, or `FaucetClaimed`. Consequently, derived receipts (`poolReceipt`, `transferReceipt`, `mandateReceipt`) cannot show exact `txHash` for counterparties' actions (e.g., when someone else settles a pool or sends you a transfer).
6. **Missing Authentication & Authorization on Server Routes:**
   - `POST /api/demo-merchant/charge` has no Privy JWT verification; any unauthenticated caller who knows a `mandateId` belonging to `DEMO_MERCHANT_ADDRESS` can trigger a charge (draining the merchant's Base Sepolia ETH for gas, bounded only by the in-memory IP rate limit).
7. **Missing Automated Execution (Keepers / Cron):**
   - `ReversibleTransfer.finalizeTransfer` requires a manual click after `unlockTime` passes.
   - `RecurringAllowance.executeCharge` has no automated billing scheduler for merchants.
8. **Single Public RPC Dependency:**
   - `contracts.ts` defaults to `https://sepolia.base.org` (`RPC_URL`), which is rate-limited for heavy `batch: true` `getPool`/`getTransfer`/`getMandate` polling.
