# Web3 & Blockchain Integration Report

**Target Network:** Base Sepolia (`chainId: 84532`, Explorer: `https://sepolia.basescan.org`)  
**Local Test Chain:** Anvil (`http://127.0.0.1:8545`, `--chain-id 84532`)  

## 1. ABI & Contract Configuration Verification
- **ABI Consistency:** Automated JSON comparison confirmed exact 1:1 equality between compiled Foundry artifacts (`SplitVault/contracts/out/*.sol/*.json`), `SplitVault/frontend/src/abi/*.abi.json`, and `backend/app/abis/*.abi.json` for `DemoUSDC` (31 entries), `GroupPoolEscrow` (36 entries), `ReversibleTransfer` (28 entries), and `RecurringAllowance` (26 entries).
- **Network & Chain ID:** `contracts.ts` exports `CHAIN = baseSepolia`, `CHAIN_ID = 84532`, `USDC_DECIMALS = 6`, `BASESCAN_URL = "https://sepolia.basescan.org"`.
- **Base Sepolia RPC Check:** Direct JSON-RPC `eth_chainId` to `https://sepolia.base.org` returned `0x14a34` (`84532`).
- **Deployed Addresses Check:** `SplitVault/frontend/.env.local` has empty contract addresses (`NEXT_PUBLIC_*_ADDRESS=`) and empty `NEXT_PUBLIC_PRIVY_APP_ID`.

## 2. Local Anvil Deployment & Transaction Lifecycle Verification
Deployed all four contracts to Anvil (`chainId: 84532`) via `DeploySplitVault.s.sol` (total gas `4,517,445`):
- `DemoUSDC`: `0x5FbDB2315678afecb367f032d93F642f64180aa3`
- `GroupPoolEscrow`: `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512`
- `ReversibleTransfer`: `0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0`
- `RecurringAllowance`: `0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9`

Verified against local Anvil using `viem` (`run-onchain-and-api-e2e.mjs`) across 4 accounts:
- Bytecode presence and chainId `84532` verified for all 4 contracts (`WEB3-01` PASS).
- `DemoUSDC.faucet()` minted 100 USDC (`100_000_000n`) and enforced 60s cooldown (`WEB3-02` PASS).
- ERC-20 `approve` + action execution (`contribute`, `initiateTransfer`, `createMandate`), event log parsing (`PoolCreated`, `PoolSettled`, `TransferInitiated`, `MandateCreated`, `MandateCharged`), balance changes, `evm_increaseTime` progression, and revert checks all succeeded (`E2E-OC-A1..A3`, `E2E-OC-B1..B3`, `API-01..04` PASS).
- `VaultClient` (`src/lib/vaultClient.ts`) transaction lifecycle verified by inspection: `preflight` (`eth_call`, tolerating `ERC20InsufficientAllowance` when approval is pending) -> `sendCalls` (batched for Privy Smart Wallet, sequential via `createSequentialSender` for embedded EOA) -> `waitForTransactionReceipt` -> `parseEventLogs` verification.

## 3. Privy & Live Base Sepolia Status (`BLOCKED`)
- **Privy Authentication (`LiveWeb3Provider.tsx`):** Configured for `loginMethods: ["email", "google"]`, `defaultChain: baseSepolia`, `createOnLogin: "users-without-wallets"`, `showWalletUIs: false`, with 4s grace fallback from Smart Wallet to embedded EOA (`self-funded`).
  - **Status:** **BLOCKED** for live verification because `NEXT_PUBLIC_PRIVY_APP_ID` is unset and no Privy credentials/OAuth session are available in this audit environment.
- **Live Base Sepolia Broadcast:** **BLOCKED** because no funded Base Sepolia `PRIVATE_KEY` or live deployed addresses exist in `.env.local` (and public broadcast requires explicit authorization).
