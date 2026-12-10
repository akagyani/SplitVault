# SplitVault

**Programmable group escrow pools, automated recurring allowances, and mistake-proof USDC transfers with walletless onboarding on Base Sepolia.**

Built for **Code Relay 5.0 (IIT Bhubaneswar — Web3 Track, Sub-Track 04: Split, Recurring & Group Payments)**, SplitVault eliminates seed phrases, gas fees, and irreversible transfer anxiety so everyday users can split bills, manage club dues, and send money with Web2 simplicity and onchain trust guarantees.

---

## Problem & Solution

Traditional payment apps (UPI, Splitwise) either track IOUs without holding funds or rely on centralized intermediaries and rigid recurring mandates. Raw Web3 wallets introduce seed phrases, gas tokens, and permanent fund loss on a single mistyped address.

SplitVault solves all three problems using programmable smart contracts paired with embedded wallet onboarding:

1. **All-or-Nothing Group Escrow Pools (`GroupPoolEscrow`):** Roommates, trip organizers, and campus clubs pool USDC toward a target amount and deadline. Funds release automatically to the vendor only when the target is met; if the deadline expires or the creator cancels, contributors reclaim 100% of their deposits onchain.
2. **Mistake-Proof Reversible Transfers (`ReversibleTransfer`):** Outgoing peer or merchant transfers sit in a time-locked escrow buffer (configurable between 60 seconds and 24 hours; 10 minutes default). Senders can cancel and reclaim funds immediately if they spot an error, or confirm early once verified.
3. **Capped Recurring Mandates & Kill-Switch (`RecurringAllowance`):** Subscriptions and club dues pull strictly capped USDC amounts once per billing cycle. Users retain self-custody and can revoke any mandate in a single click to block future debits onchain.
4. **Walletless, Gasless UX (`Privy` + `viem`):** Users authenticate via Email or Google (`@privy-io/react-auth`), receive an embedded smart wallet automatically, claim testnet funds via a built-in `DemoUSDC` faucet, and inspect verifiable BaseScan receipts.

---

## Architecture Overview

| Layer | Module / Contract | Responsibility |
| :--- | :--- | :--- |
| **Authentication & Wallet** | `AppProviders.tsx`, `Web3Provider.tsx`, `LiveWeb3Provider.tsx` | Passwordless Email & Google login, automatic embedded wallet provisioning on Base Sepolia (`chainId: 84532`), and gas sponsorship support. |
| **Frontend State & Hooks** | `useSplitVault.ts`, `vaultClient.ts`, `demoEngine.ts`, `useTxRunner.ts` | Unified `viem` contract client with automatic ERC-20 `approve` + action execution, receipt generation (`useReceipts.tsx`), and interactive Demo Mode fallback. |
| **Merchant Charge API** | `src/app/api/demo-merchant/charge/route.ts` | Server-side Next.js API route demonstrating automated merchant/club billing pulls against active `RecurringAllowance` mandates. |
| **Token Layer** | `DemoUSDC.sol` | 6-decimal ERC-20 test stablecoin (`USDC`) with a built-in rate-limited `faucet()` (`100 USDC` per 60s) and `mintTo()` demo helper. |
| **Group Escrow** | `GroupPoolEscrow.sol` | Multi-party USDC escrow holding contributions until `targetAmount` triggers instant vendor settlement or `deadline`/`cancelPool` unlocks `claimRefund`. |
| **Undo Buffer** | `ReversibleTransfer.sol` | Time-locked transfer escrow supporting `cancelTransfer` prior to `unlockTime`, `confirmImmediate` by sender, and `finalizeTransfer` after expiry. |
| **Recurring Mandates** | `RecurringAllowance.sol` | Per-period capped pull-payment mandates (`executeCharge`) with instant payer revocation (`revokeMandate`). |

---

## Core Smart Contracts (`contracts/src/`)

### 1. `DemoUSDC.sol`
* **Purpose:** 6-decimal ERC-20 mock stablecoin (`SplitVault Demo USDC`, symbol `USDC`) used across all escrow and recurring flows on testnet.
* **Key Functions:**
  * `faucet()`: Mints `100 * 10^6` (100 USDC) to `msg.sender` with a 60-second per-address cooldown.
  * `mintTo(address to, uint256 amount)`: Helper mint capped at `10,000 * 10^6` USDC per call for judge and demo testing.

### 2. `GroupPoolEscrow.sol`
* **Purpose:** Trustless multi-party group pooling for shared rent, trips, and club vendor payouts.
* **Key Functions & Events:**
  * `createPool(string title, address vendor, uint256 targetAmount, uint256 expectedParticipants, uint256 durationSeconds) returns (uint256 poolId)` — Emits `PoolCreated`.
  * `contribute(uint256 poolId, uint256 amount)` — Pulls USDC via `SafeERC20`; automatically transfers `totalDeposited` to `vendor` and marks `settled = true` once `totalDeposited >= targetAmount` (emits `PoolSettled`).
  * `cancelPool(uint256 poolId)` — Callable by `creator` prior to settlement to unlock contributor refunds immediately.
  * `claimRefund(uint256 poolId)` — Reentrancy-guarded refund returning 100% of a contributor's deposit once `block.timestamp > deadline` or `cancelled == true` (emits `RefundClaimed`).

### 3. `ReversibleTransfer.sol`
* **Purpose:** Time-locked escrow buffer protecting first-time users from sending funds to an incorrect address or wrong amount.
* **Key Functions & Events:**
  * `initiateTransfer(address recipient, uint256 amount, uint256 undoWindowSeconds, string note) returns (uint256 transferId)` — Locks USDC in escrow for `undoWindowSeconds` (clamped between `60s` and `86400s`, emitting `TransferInitiated`).
  * `cancelTransfer(uint256 transferId)` — Callable exclusively by `sender` while `status == Pending` and `block.timestamp < unlockTime`; refunds full USDC amount (emits `TransferCancelled`).
  * `confirmImmediate(uint256 transferId)` — Allows `sender` to waive the remaining undo window and release funds immediately.
  * `finalizeTransfer(uint256 transferId)` — Settles USDC to `recipient` once `block.timestamp >= unlockTime` (emits `TransferFinalized`).

### 4. `RecurringAllowance.sol`
* **Purpose:** Bounded recurring billing mandates for subscriptions, club dues, and stipends with instant user revocation.
* **Key Functions & Events:**
  * `createMandate(address payee, string label, uint256 maxAmountPerPeriod, uint256 periodSeconds) returns (uint256 mandateId)` — Registers a recurring spending limit (emits `MandateCreated`).
  * `executeCharge(uint256 mandateId, uint256 amount)` — Callable by `payee` once per `periodSeconds` up to `maxAmountPerPeriod` (emits `MandateCharged`).
  * `revokeMandate(uint256 mandateId)` — One-click kill-switch callable by `payer` that sets `active = false` onchain and blocks all subsequent charges (emits `MandateRevoked`).

---

## Tech Stack

* **Smart Contracts:** Solidity (`^0.8.24`), Foundry (`forge`, `anvil`, `cast`), OpenZeppelin Contracts (`ReentrancyGuard`, `SafeERC20`, `ERC20`), `forge-std`
* **Network:** Base Sepolia Testnet (`Chain ID: 84532`, Explorer: `https://sepolia.basescan.org`)
* **Frontend Framework:** Next.js (App Router, `next.config.ts`), React, TypeScript (`tsconfig.json`)
* **Web3 & Auth SDKs:** `@privy-io/react-auth` (Email/Google login + embedded wallets), `viem`
* **Styling & UI:** Tailwind CSS (`postcss.config.mjs`), `lucide-react`, `clsx`, `tailwind-merge`

---

## Repository Structure

```text
SplitVault/
├── contracts/
│   ├── foundry.toml                     # Solc, optimizer & Base Sepolia config
│   ├── .env.example                     # RPC, deployer key & Basescan API template
│   ├── README.md                        # Contract workspace notes
│   ├── lib/                             # forge-std & openzeppelin-contracts
│   ├── src/
│   │   ├── DemoUSDC.sol                 # 6-decimal testnet USDC + faucet
│   │   ├── GroupPoolEscrow.sol          # All-or-nothing group split escrow
│   │   ├── RecurringAllowance.sol       # Period-capped mandates + kill-switch
│   │   └── ReversibleTransfer.sol       # Time-locked undoable transfer buffer
│   └── test/
│       └── SplitVault.t.sol             # Foundry unit & edge-case test suite
├── frontend/
│   ├── .env.example                     # Privy App ID & contract address template
│   ├── eslint.config.mjs
│   ├── next.config.ts
│   ├── package.json
│   ├── postcss.config.mjs
│   ├── tsconfig.json
│   └── src/
│       ├── abi/                         # Exported JSON & TypeScript contract ABIs
│       │   ├── DemoUSDC.abi.json / DemoUSDC.ts
│       │   ├── GroupPoolEscrow.abi.json / GroupPoolEscrow.ts
│       │   ├── RecurringAllowance.abi.json / RecurringAllowance.ts
│       │   ├── ReversibleTransfer.abi.json / ReversibleTransfer.ts
│       │   └── index.ts
│       ├── app/
│       │   ├── api/demo-merchant/charge/route.ts
│       │   ├── globals.css
│       │   ├── layout.tsx
│       │   └── page.tsx                 # Main 3-tab dashboard & onboarding view
│       ├── components/
│       │   ├── GroupPoolsTab.tsx        # Split pool creation, progress & refunds
│       │   ├── ReversibleSendTab.tsx    # Live countdown undo buffer & claims
│       │   ├── RecurringTab.tsx         # Mandates, merchant charge demo & kill-switch
│       │   ├── JudgeHelper.tsx          # 1-click demo address, faucet & Web2 vs Web3 guide
│       │   ├── LandingHero.tsx          # Passwordless onboarding screen
│       │   ├── Navbar.tsx               # USDC balance pill, faucet trigger & user menu
│       │   ├── NoticeBanner.tsx         # Network & mode status banner
│       │   ├── ReceiptModal.tsx         # Verifiable BaseScan transaction receipt
│       │   ├── ReceiptsDrawer.tsx       # Activity history drawer
│       │   ├── pools/                   # CreatePoolModal.tsx & PayShareModal.tsx
│       │   └── ui/                      # Badge, Button, EmptyState, Fields, Logo, Overlay, Segmented, SplitBar, TabHeader, Toaster
│       ├── hooks/                       # useAutoList, useCopy, useDemoFaucet, useNow, useReceipts, useSplitVault, useTxRunner
│       ├── lib/                         # cn, contracts, demoEngine, derive, directory, errors, format, receipts, types, vaultClient
│       └── providers/                   # AppProviders, LiveWeb3Provider, Web3Provider
├── .gitignore
├── LICENSE
└── README.md
