# SplitVault — Independent Adversarial Security Audit

**Auditor:** Independent Principal Security Engineer  
**Target:** SplitVault (Solidity Contracts, FastAPI Backend, Privy Auth, Event Indexer, Supabase PostgreSQL, Docker, Next.js Adapter)  
**Network:** Base Sepolia (`chainId: 84532`)  
**Constraint:** No code was modified during this audit; findings are presented for review before remediation.

---

## 1. Executive Summary

SplitVault's core Solidity contracts (`DemoUSDC`, `GroupPoolEscrow`, `ReversibleTransfer`, `RecurringAllowance`) enforce strong on-chain invariants using `ReentrancyGuard`, `SafeERC20`, checks-effects-interactions, and explicit access controls (`msg.sender == creator/sender/payer/payee`). Similarly, the FastAPI backend properly validates Privy ES256 JWTs, uses parameterized SQLAlchemy queries, enables PostgreSQL RLS on all 13 tables, and redacts secrets in `structlog`.

However, this audit identified **1 Critical**, **3 High**, **3 Medium**, and **3 Low** severity findings—primarily at the **trust boundary between the frozen Next.js client, the merchant charging adapter, the receipt verification endpoint, and the indexer's reorg rollback logic**.

**Final Deployment Verdict:** **DO NOT DEPLOY TO PRODUCTION / REAL-VALUE MAINNET** until **C-01**, **H-01**, **H-02**, and **H-03** are resolved. Acceptable for **Base Sepolia hackathon/testnet demo only** with awareness of `C-01` (any user can trigger charges on demo-merchant mandates).

---

## 2. Critical Findings

### [C-01] Unauthenticated Attacker Can Trigger Charges on Another User's Mandate via Next.js Adapter
- **Affected Files:**
  - `SplitVault/frontend/src/app/api/demo-merchant/charge/route.ts` (lines 46–90)
  - `backend/app/api/dependencies.py` (`get_merchant_caller`, lines 87–97)
  - `backend/app/api/v1/endpoints/merchant.py` (`charge_mandate`, lines 31–48)
  - `backend/app/services/merchant/merchant_service.py` (`execute_demo_charge`, lines 73–75)
- **Root Cause:**
  - Because the frozen frontend `VaultClient.simulateMerchantCharge` sends `POST /api/demo-merchant/charge` **without** an `Authorization: Bearer <privy-token>` header, the Next.js adapter forwards the request to FastAPI with `X-Internal-Service-Key`.
  - In `get_merchant_caller`, `X-Internal-Service-Key` returns `MerchantCaller(identity=None, is_internal_adapter=True)`.
  - In `charge_mandate`, `verified_wallets` remains `None`, which **skips** `mandate["payer"] not in verified_wallets` in `MerchantPaymentService`.
- **Exploit Scenario & Reproduction:**
  1. Victim creates a mandate (`mandateId = 7`) with `payee = DEMO_MERCHANT_ADDRESS`.
  2. Unauthenticated attacker sends `POST /api/demo-merchant/charge` with `{"mandateId": "7"}` (and iterates `1, 2, 3...`).
  3. FastAPI verifies `mandate.payee == DEMO_MERCHANT_ADDRESS`, skips payer ownership check, and signs + submits `executeCharge(7, maxAmountPerPeriod)`, charging the victim's wallet and draining the merchant wallet's Base Sepolia ETH for gas.
- **Recommended Remediation:**
  - In production, require `Authorization: Bearer <privy-token>` from the client (requires a minimal non-UI update to `VaultClient.simulateMerchantCharge` to attach `getAccessToken()`, which is currently frozen) OR restrict the adapter so `DEMO_MERCHANT_PRIVATE_KEY` is strictly disabled outside testnet demo mode.

---

## 3. High-Severity Findings

### [H-01] Reorg Rollback Deletes `indexed_events` Without Rolling Back Projected Tables (`pools`, `transfers`, `mandates`)
- **Affected Files:**
  - `backend/app/workers/indexer.py` (lines 51–71)
  - `backend/app/repositories/vault_repo.py` (`delete_events_after_block`, lines 200–209)
- **Root Cause:**
  - When `chain_hash != cursor.last_block_hash`, `indexer.py` calls `delete_events_after_block(addr, rollback_to)` and resets `indexer_cursors.last_block = rollback_to`.
  - However, it **does not** revert or recompute rows in `pools`, `pool_contributions`, `transfers`, `mandates`, or `mandate_charges` that were mutated by blocks `> rollback_to`.
- **Exploit / Failure Scenario:**
  1. A `PoolSettled` or `MandateRevoked` event is indexed in block `N`.
  2. Block `N` is orphaned in a Base Sepolia reorg and the transaction is dropped or delayed.
  3. The indexer rolls back `indexed_events` and replays, but `pools.settled = true` or `mandates.active = false` remains stuck in PostgreSQL, desynchronizing DB state from on-chain truth.
- **Recommended Remediation:**
  - On reorg detection, either (a) recompute affected entities by calling `contracts.get_pool` / `get_transfer` / `get_mandate` for any IDs touched in `indexed_events` with `block_number > rollback_to`, or (b) rebuild projections from `indexed_events` for affected IDs.

### [H-02] `POST /api/v1/receipts` Allows Authenticated Users to Falsify Payment History with Another User's `tx_hash`
- **Affected Files:**
  - `backend/app/services/receipts/receipt_service.py` (`save_receipt`, lines 42–45)
  - `backend/app/services/blockchain/contracts.py` (`verify_splitvault_transaction`, lines 165–179)
- **Root Cause:**
  - `verify_splitvault_transaction(tx_hash)` only checks `receipt.status == 1` and that at least one log address is in `{DemoUSDC, GroupPoolEscrow, ReversibleTransfer, RecurringAllowance}`.
  - It **never** verifies that the authenticated user's wallet was `from`/indexed participant in the transaction, nor that `amount`, `kind`, `refId`, or `event` in the request body match the decoded on-chain event.
- **Exploit Scenario & Reproduction:**
  1. Attacker authenticates with their own Privy account.
  2. Attacker copies any confirmed SplitVault `tx_hash` from BaseScan (e.g., Bob's `$500` pool contribution).
  3. Attacker sends `POST /api/v1/receipts` with `hash: <Bob's tx_hash>`, `amount: "999999999999"`, `title: "Fake Payout"`, `statusLabel: "Paid"`.
  4. Backend returns `201 Created` and persists the falsified receipt under the attacker's wallet.
- **Recommended Remediation:**
  - Decode the transaction's logs against SplitVault ABIs in `verify_splitvault_transaction`, assert that at least one event's participant (`creator`, `contributor`, `sender`, `recipient`, `payer`, `payee`, `account`) matches `wallet_address`, and derive/validate `amount` and `refId` from the decoded event.

### [H-03] `X-Forwarded-For` Spoofing Bypasses `POST /api/v1/merchant/charge` Rate Limiting
- **Affected Files:**
  - `backend/app/api/v1/endpoints/merchant.py` (lines 27–29)
  - `SplitVault/frontend/src/app/api/demo-merchant/charge/route.ts` (lines 60–61)
  - `backend/app/services/merchant/merchant_service.py` (lines 58–62)
- **Root Cause:**
  - For unauthenticated adapter requests (`rate_key = client_ip`), `charge_mandate` trusts the first comma-separated IP in `X-Forwarded-For` directly from the client.
- **Exploit Scenario & Reproduction:**
  1. Attacker sends 12 requests, hits `429 rate-limited`, then rotates `X-Forwarded-For: 10.0.0.1`, `10.0.0.2`, etc.
  2. Every request gets a fresh `rate_limits` bucket, allowing unlimited merchant charge attempts and gas exhaustion.
- **Recommended Remediation:**
  - Trust `X-Forwarded-For` **only** from known reverse-proxy hops (or use the rightmost/platform-verified IP header), and add a global per-`mandate_id` rate limit (`e.g. 3 req / 60s per mandate_id`) in `MerchantPaymentService`.

---

## 4. Medium-Severity Findings

### [M-01] TOCTOU Race Conditions on `has_inflight_merchant_job` & `Idempotency-Key`
- **Affected Files:**
  - `backend/app/services/merchant/merchant_service.py` (lines 48–55, 125–145)
  - `backend/app/repositories/vault_repo.py` (lines 211–220)
- **Root Cause:**
  - Two concurrent `POST /api/v1/merchant/charge` requests with the same `Idempotency-Key` (or same `mandateId`) can both pass `get_idempotency` and `has_inflight_merchant_job` before either commits `MerchantChargeJob(status="PENDING")`. Both will call `submit_merchant_charge` (using the same `pending` nonce or double-submitting).
- **Recommended Remediation:**
  - Enforce a PostgreSQL partial unique index on `merchant_charge_jobs(mandate_id) WHERE status IN ('PENDING', 'SUBMITTED')` and insert a placeholder `idempotency_keys` row (`in_progress`) **before** submitting the transaction.

### [M-02] In-Memory Privy Wallet Cache (`_user_cache`) Delay on Wallet Unlinking
- **Affected Files:** `backend/app/services/auth/privy_service.py` (lines 38, 95–98)
- **Root Cause:** `_user_cache` caches `privy_did -> wallets` for 300 seconds in-process. If a user unlinks a compromised external wallet in Privy, the backend continues treating it as owned for up to 5 minutes (and `wallets` rows are never deleted on unlink).
- **Recommended Remediation:** Sync `wallets` by removing addresses no longer present in Privy's `linked_accounts`, and reduce cache TTL or invalidate on `POST /api/v1/auth/session`.

### [M-03] `IndexerCursor` Stores `to_block_hash` Without Checking `from_block` Parent Continuity
- **Affected Files:** `backend/app/workers/indexer.py` (lines 51–103)
- **Root Cause:** The indexer checks `cursor.last_block_hash` at the start of a tick, but if a reorg occurs *between* `get_contract_events` and `get_block_hash(to_block)`, it could store a canonical `to_block_hash` for logs fetched from the orphaned fork.
- **Recommended Remediation:** Fetch `to_block` hash **before** `get_contract_events` (or verify `logs[i].blockHash` matches canonical chain).

---

## 5. Low-Severity & Informational Findings

### [L-01] `DemoUSDC.sol` Open `mintTo` & Sybil-Bypassable Faucet (Testnet-Only by Design)
- **Affected File:** `SplitVault/contracts/src/DemoUSDC.sol` (lines 70–91)
- **Observation:** `mintTo(to, amount)` is permissionless (up to `10,000 USDC` per call) and `faucet()` cooldown is per-address. Intentional for Base Sepolia hackathon demos (`@dev TESTNET ONLY`), but must **never** be deployed to mainnet.

### [L-02] `GroupPoolEscrow.sol` Accepts Target Overshoot
- **Affected File:** `SplitVault/contracts/src/GroupPoolEscrow.sol` (lines 177–211)
- **Observation:** If a pool needs `$10` to reach `targetAmount` and a user calls `contribute(poolId, $50)`, the full `$50` is pulled and paid to `vendor`. Documented in NatSpec; frontend should cap inputs, and users should be aware.

### [L-03] Broad `Exception` Catch in `GET /api/v1/health`
- **Affected File:** `backend/app/api/v1/endpoints/health.py` (lines 25–35)
- **Observation:** Swallows DB/RPC exceptions silently without logging, making operational triage harder. Log warnings with `logger.warning` while keeping the `503` response body free of internal details.

---

## 6. Frontend Compatibility & Solidity State Transition Verification

- **Solidity vs. Backend State Transitions:**
  - `GroupPoolEscrow`: `PoolCreated` → `Contributed` → `PoolSettled` / `PoolCancelled` → `RefundClaimed` match `PoolService.apply_event` and `derivePool`.
  - `ReversibleTransfer`: `TransferInitiated (0)` → `TransferFinalized (1)` / `TransferCancelled (2)` match `TransferService.apply_event` and `deriveTransfer`.
  - `RecurringAllowance`: `MandateCreated` → `MandateCharged` → `MandateRevoked` match `MandateService.apply_event` and `deriveMandate`.
- **Frontend API Contract Compatibility:**
  - `POST /api/demo-merchant/charge` remains 100% compatible via the Next.js thin adapter (`{ mandateId, amount }` → `{ hash }` or `{ error, code }`).
  - `VaultClient` (`viem` + Privy) currently reads directly from Base Sepolia RPC (`fetchPools`, `fetchTransfers`, `fetchMandates`) and `localStorage` (`useReceipts`). The new `/api/v1/*` endpoints are additive and ready whenever `VaultClient` is wired to consume them, with **C-01** being the key security trade-off of keeping `VaultClient.simulateMerchantCharge` unauthenticated.
