# Smart Contract Security Report

**Workspace:** `SplitVault/contracts/`  
**Compiler:** Solc `0.8.24` (EVM: `cancun`, optimizer: `true`, runs: `200`)  
**Libraries:** OpenZeppelin Contracts `v5.7.0`, `forge-std`  

## 1. Compilation, Size & Coverage Summary
| Contract | Runtime Size (B) | Initcode Size (B) | Runtime Margin (B) | Line / Branch / Func Coverage |
| --- | ---: | ---: | ---: | --- |
| `DemoUSDC` | 2,471 | 2,962 | 22,105 | 100.00% (18/18, 6/6, 5/5) |
| `GroupPoolEscrow` | 4,683 | 4,911 | 19,893 | 100.00% (64/64, 20/20, 10/10) |
| `ReversibleTransfer` | 3,840 | 4,067 | 20,736 | 100.00% (45/45, 16/16, 8/8) |
| `RecurringAllowance` | 3,509 | 3,722 | 21,067 | 100.00% (41/41, 16/16, 8/8) |
| **Total (`src/`)** | — | — | — | **100.00% (168/168 lines, 234/234 stmts, 58/58 branches, 31/31 funcs)** |

## 2. Static Analysis (Slither 0.11.6 & Forge Lint)
- **Slither (`--filter-paths "lib|test|script"`):** Analyzed 16 contracts across 102 detectors; 10 detector findings reported:
  1. `arbitrary-send-erc20` (`RecurringAllowance.sol#162`): `usdc.safeTransferFrom(m.payer, m.payee, amount)` — **False Positive (By Design)**. `m.payer` explicitly creates the mandate (`createMandate`), `msg.sender == m.payee` is enforced, `m.active == true`, `amount <= m.maxAmountPerPeriod`, and `block.timestamp >= availableAt` are verified before pulling funds.
  2. `incorrect-equality` (`DemoUSDC.sol#97`): `last == 0` — **False Positive**. Sentinel check indicating an address has never claimed from `faucet()`.
  3. `timestamp` (8 occurrences across `DemoUSDC.sol`, `GroupPoolEscrow.sol`, `ReversibleTransfer.sol`, `RecurringAllowance.sol`): Standard time-window comparisons (`60s` to `365 days` in escrow/faucet, `1s` to `365 days` in `RecurringAllowance`). Acceptable on Base Sepolia (~2s block time).

## 3. Contract-by-Contract Security Review

### A. `DemoUSDC.sol`
- **Access Control & Limits:** `faucet()` mints `100 * 10^6` (6 decimals) with a 60s per-address cooldown. `mintTo(address to, uint256 amount)` is intentionally permissionless (`@dev TESTNET ONLY`) and capped at `10,000 * 10^6` per call.
- **Safety:** Zero-address recipient reverts (`InvalidRecipient`), zero amount reverts (`ZeroAmount`), initial supply is `0`, ERC-20 `transfer`/`approve`/`transferFrom` revert on zero-address or insufficient balance/allowance.
- **Finding [L-01 / Informational]:** Permissionless `mintTo` and Sybil-bypassable `faucet()` are strictly testnet-only; never deploy `DemoUSDC` on mainnet.

### B. `GroupPoolEscrow.sol`
- **Reentrancy & Accounting:** `contribute` and `claimRefund` use `nonReentrant` (`ReentrancyGuard`), `SafeERC20`, and Checks-Effects-Interactions (`contributions` and `totalDeposited`/`totalRefunded` updated before `safeTransferFrom`/`safeTransfer`). Verified via `ReentrantMockUSDC` callback attack tests (`test_groupPool_reentrancyBlockedOnContributeAndClaimRefund`).
- **State Machine:** `PoolCreated` -> `Contributed` -> (`PoolSettled` when `totalDeposited >= targetAmount` OR `PoolCancelled` -> `RefundClaimed`). Once `settled` or `cancelled`, further contributions revert; duplicate or non-contributor refunds revert.
- **Finding [L-02 / Design Discrepancy]:** `expectedParticipants` (`GroupPoolEscrow.sol#L137`) is **informational only** and not enforced onchain. A single contributor paying `>= targetAmount` settles a pool even if `expectedParticipants == 5`, and more than `expectedParticipants` addresses can contribute. Additionally, a contribution exceeding remaining target (`newTotal > targetAmount`) is accepted in full and transferred to `vendor` without refunding excess (`GroupPoolEscrow.sol#L178, L209`). Confirmed in `test_groupPool_expectedParticipantsIsInformationalOnly` and `test_contribute_overshootIsAcceptedInFullAndPaidToVendor`.
- **Token Assumption:** Assumes standard non-fee-on-transfer ERC-20 (`DemoUSDC`), enforced via `immutable usdc`.

### C. `ReversibleTransfer.sol`
- **Reentrancy & State Transitions:** `initiateTransfer`, `cancelTransfer`, `finalizeTransfer`, `confirmImmediate` all use `nonReentrant` and `SafeERC20`. Verified against `ReentrantMockUSDC` callbacks (`test_reversibleTransfer_reentrancyBlockedOnCancelAndFinalize`).
- **Bounds & Boundaries:** `undoWindowSeconds` is clamped to `[60, 86400]` (UI defaults to `600` seconds). At `block.timestamp == unlockTime`, `cancelTransfer` reverts (`UndoWindowClosed`) and `finalizeTransfer` succeeds (`block.timestamp >= unlockTime`). Self-transfers, zero address, and `address(this)` revert (`InvalidRecipient`).
- **Invariant Proven:** Across 256 stateful invariant runs (128,000 calls), `usdc.balanceOf(address(rev)) == locked - refunded - finalized` and every transfer settles at most once (either sender refund or recipient payout, never both).

### D. `RecurringAllowance.sol`
- **Access Control & Pull Limits:** Only `payer` can `createMandate` (as `msg.sender`) and `revokeMandate`. Only `payee` can `executeCharge`. Per-charge `amount` is bounded to `(0, maxAmountPerPeriod]`, once per `periodSeconds` (`1s .. 365 days`).
- **Reentrancy & Token Safety:** `executeCharge` uses `nonReentrant` and CEI (`lastChargedAt` and `totalCharged` updated before `safeTransferFrom`). Verified against `ReentrantMockUSDC` (`test_recurringAllowance_reentrancyBlockedOnExecuteCharge`).
- **Invariant Proven:** Contract balance is always `0`; `revokeMandate` sets `active = false` irreversibly and 0 charges succeed post-revocation across 128,000 invariant calls.

## 4. Test Execution Summary (`SplitVault.t.sol` + `SplitVaultAudit.t.sol`)
- **Command:** `forge test -vvv --fuzz-runs 1000 --fuzz-seed 0x20261212`
- **Result:** **89 / 89 tests passed** (78 original + 10 new security/mock-token/fuzz tests + 1 stateful `StdInvariant` suite with 3 invariants across 256 runs / 128,000 calls). 0 failed, 0 skipped.
