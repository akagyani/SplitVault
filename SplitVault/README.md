# SplitVault

> For a credential-free frontend preview, follow the [dedicated simulation deployment guide](../docs/DEMO_DEPLOYMENT.md). The live settings below are for a separately reviewed Base Sepolia trial; no production funds or signing credentials are required for simulation.

Split, recurring and group payments on **Base Sepolia** (chain id `84532`) — Code Relay 5.0, Web3 Track, Sub-Track 04.

```
.
├── contracts/   Foundry workspace (solc 0.8.24, OpenZeppelin v5.7.0)
└── frontend/    Next.js 15 (App Router) + TypeScript + Tailwind + viem + Privy
```

**Prerequisites:** [Foundry](https://book.getfoundry.sh/getting-started/installation) and Node.js 20+.

## Deploy checklist (Base Sepolia, then Vercel)

**Before you start:** a throwaway wallet with Base Sepolia ETH (any faucet), a BaseScan/Etherscan API key, and a Privy app id. Copy `contracts/.env.example` to `contracts/.env` and fill in `PRIVATE_KEY` and `BASESCAN_API_KEY`.

**1. Deploy and verify the four contracts** (from the repo root)

```bash
cd contracts && source .env && forge script script/DeploySplitVault.s.sol:DeploySplitVault --rpc-url base_sepolia --private-key $PRIVATE_KEY --broadcast --verify | tee deploy.log
```

**2. Put the four addresses in `frontend/.env.local`** (still in `contracts/`; replace `YOUR_PRIVY_APP_ID`)

```bash
{ grep -oE 'NEXT_PUBLIC_[A-Z_]+_ADDRESS=0x[0-9a-fA-F]{40}' deploy.log; echo 'NEXT_PUBLIC_PRIVY_APP_ID=YOUR_PRIVY_APP_ID'; } > ../frontend/.env.local
```

This is the same as pasting the four `NEXT_PUBLIC_*` lines the deploy script prints. It overwrites the file, so restore any `NEXT_PUBLIC_DEMO_MERCHANT_ADDRESS`, `FASTAPI_INTERNAL_URL`, and `INTERNAL_SERVICE_KEY` settings afterwards.

**3. Deploy to Vercel** (this copies every filled-in line of `.env.local` into the Vercel project, then deploys)

```bash
cd ../frontend && npx vercel login && npx vercel link --yes && grep -E '^[A-Z0-9_]+=.+' .env.local | while IFS='=' read -r k v; do printf %s "$v" | npx vercel env add "$k" production; done && npx vercel --prod
```

The last line printed is the production URL: that is the prototype link for the Round 1 PPT. Without the dashboard, the same thing is: import the repo in Vercel, set **Root Directory** to `frontend`, paste the variables from `.env.local`, and deploy.

**After the first deploy:**
- In the Privy dashboard, add the Vercel URL under allowed origins and make sure Google login is on, or sign-in will be refused on the live site.
- Open the site, sign in, press **Claim $100 Demo USDC** in the Judge quick-test helper, and make one payment so a real receipt exists.
- If you skip the Privy id or any address, the deployed site still runs fully in Demo Mode, so the link always works for judges.
- `npx vercel env add` refuses a variable that already exists. To change one later, use `npx vercel env rm NAME production` first, or edit it in the dashboard.

## Contracts

```bash
cd contracts
cp .env.example .env        # BASE_SEPOLIA_RPC_URL, PRIVATE_KEY, BASESCAN_API_KEY

forge build                 # compile
forge test -vvv             # run tests (78 tests, 100% line/branch coverage of src/)
forge coverage --report summary --no-match-coverage "(test|script)"
forge fmt                   # format
```

| Contract | Purpose |
| --- | --- |
| `DemoUSDC` | 6-decimal test USDC: `faucet()` (100 USDC / 60 s) and capped `mintTo` |
| `GroupPoolEscrow` | Pooled funding for a vendor; auto-pays on target, refunds on expiry or cancel |
| `ReversibleTransfer` | Escrowed transfers with a 60 s – 24 h undo window |
| `RecurringAllowance` | Per-period capped pull-payment mandates with an instant kill-switch |

### Deploy to Base Sepolia

Use a throwaway testnet wallet funded from a Base Sepolia faucet.

```bash
cd contracts
source .env
forge script script/DeploySplitVault.s.sol:DeploySplitVault \
  --rpc-url base_sepolia \
  --private-key $PRIVATE_KEY \
  --broadcast --verify
```

The script prints the four addresses as `NEXT_PUBLIC_*=0x...` lines. Paste them into `frontend/.env.local`.

Dry-run without spending gas (omit `--broadcast`), or try it against a local chain: `anvil` in one terminal, then run the script with `--rpc-url http://127.0.0.1:8545`.

Verification goes through the Etherscan V2 API (`BASESCAN_API_KEY`). To verify an already-deployed contract:

```bash
forge verify-contract <ADDRESS> src/<File>.sol:<Contract> --chain base-sepolia --watch
```

### Export ABIs to the frontend

```bash
cd frontend
npm run abi:export          # forge build + writes frontend/src/abi/
```

Writes `<Contract>.abi.json` and a typed `<Contract>.ts` (`as const`) per contract plus an `index.ts` barrel, so viem infers exact function names, arguments and event shapes:

```ts
import { encodeFunctionData } from "viem";
import { groupPoolEscrowAbi } from "@/abi";

encodeFunctionData({ abi: groupPoolEscrowAbi, functionName: "contribute", args: [1n, 100_000_000n] });
```

Re-run it after any contract change. The files in `src/abi/` are generated, so don't edit them by hand.

### Dependencies

`lib/` is vendored (installed with `--no-git`). To reinstall:

```bash
forge install --no-git foundry-rs/forge-std OpenZeppelin/openzeppelin-contracts@v5.7.0
```

## Frontend

```bash
cd frontend
cp .env.example .env.local  # Privy app id, RPC URL, deployed contract addresses
npm install

npm run dev                 # http://localhost:3000
npm run build               # production build
npm run lint
```

### Interface (`frontend/src/app/` and `frontend/src/components/`)

A consumer-payment-app UI over the Web3 layer: dollar amounts, status badges and plain-English receipts. No hex, selectors or gas appear on screen.

| Path | What it is |
| --- | --- |
| `app/page.tsx` | Landing hero when signed out. Dashboard when signed in: Group Pools, Send, Recurring tabs plus the Receipts drawer |
| `components/Navbar.tsx` | Logo, "Base Sepolia Testnet" pill, live USDC balance, "Get $100 Demo Funds", profile pill (click to copy wallet address) and Sign out |
| `components/LandingHero.tsx` | Headline, the three superpowers and the single "Continue with Email or Google" button |
| `components/GroupPoolsTab.tsx` | Create Split Pool, progress (`$150 / $200 USDC`, `3 of 4 paid`), countdown, Pay My Share, Cancel Pool, Claim Refund |
| `components/ReversibleSendTab.tsx` | Send with a 2 min, 10 min or 1 hour undo window. Live outgoing and incoming feed with a ticking clock, Undo & Reclaim Funds, Confirm Now, Finalize & Claim |
| `components/RecurringTab.tsx` | Create subscription (name, payee, max cap, 1 min demo or 30 day cycle), Simulate Merchant Charge, Kill Switch (Revoke) |
| `components/JudgeHelper.tsx` | Collapsible "Judge quick-test helper" on the dashboard: 1-click $100 demo USDC, 1-click copy of a second test wallet (`0x7099…79C8`), and a Web2 vs SplitVault Web3 drawer naming the contract that protects each tab (live BaseScan links once deployed) |
| `components/ReceiptModal.tsx`, `ReceiptsDrawer.tsx` | Amount, time, status, plain-English summary and "Verify on BaseScan" for every action |
| `components/ui/` | Buttons, dialogs, fields, badges, split bar, toasts |
| `app/api/demo-merchant/charge/route.ts` | Server route behind Simulate Merchant Charge in live mode (see below) |

```bash
cd frontend
npm run dev     # Demo Mode needs no env vars: starts signed out, then "Continue with Email or Google"
```

The second test wallet is the public Anvil account #1, so its key is known to everyone: use it with demo dollars only. In Demo Mode a banner offers **Skip ahead** (2 min, 10 min, 1 hour, 1 day) so deadlines, undo windows, refunds and billing cycles can be shown in seconds. Every countdown follows the same simulated clock.

### Simulate Merchant Charge (live mode)

`RecurringAllowance.executeCharge` can only be called by the payee, so a live demo needs a wallet that acts as the merchant:

1. Create a throwaway wallet, fund it with a little Base Sepolia ETH (it pays its own gas).
2. Set `NEXT_PUBLIC_DEMO_MERCHANT_ADDRESS` (its address), `FASTAPI_INTERNAL_URL`, and `INTERNAL_SERVICE_KEY` in `frontend/.env.local`. Keep the private key in the backend's `DEMO_MERCHANT_PRIVATE_KEY` setting only; use a matching internal service key, configured Privy authentication, and the same testnet contracts in the backend.
3. Sign in and create a subscription with "Use Demo Merchant" as the payee. Only the verified payer can trigger the demo charge through the authenticated API.

The Next.js route forwards the signed-in user's access token to FastAPI, which verifies ownership before signing. Standalone frontend deployments without FastAPI cannot simulate live merchant charges. Direct payee transactions and the simulated offline demo are unchanged. The contract still enforces the cap, billing period and revocation.

### Web3 foundation (`frontend/src/`)

| Path | What it does |
| --- | --- |
| `lib/contracts.ts` | Typed addresses from `NEXT_PUBLIC_*`, `formatUSDC` / `parseUSDC` / `shortenAddress`, BaseScan Sepolia link builders |
| `providers/Web3Provider.tsx` | Mounted once through `providers/AppProviders.tsx` in `app/layout.tsx`. Picks live or demo mode |
| `providers/LiveWeb3Provider.tsx` | Privy (email + Google, embedded wallet) and a gasless smart wallet on Base Sepolia. Lazy-loaded |
| `hooks/useSplitVault.ts` | The one hook the UI uses: session, balance, faucet, pools, transfers, mandates |
| `lib/vaultClient.ts` | On-chain backend: preflight check, approve + action in one flow, receipt and event verification |
| `lib/demoEngine.ts` | Simulated backend that enforces the same contract rules |
| `lib/errors.ts` | Turns every failure into plain English. No hex, selectors or stack traces reach the UI |

```tsx
const { userAddress, usdcBalance, claimDemoFaucet, contributeToPool, fetchPools } = useSplitVault();

await claimDemoFaucet();                              // $100 test USDC
await contributeToPool(1n, parseUSDC("12.50"));       // approve + contribute as one step
const pools = await fetchPools();                     // UI-ready: status, progressPct, canRefund, ...
formatUSDC(usdcBalance);                              // "$12.50"
```

Actions throw a `VaultError` whose `message` is always safe to show to a user (`error.code` carries the contract error name). Lists re-fetch cleanly with `activityVersion` as an effect dependency.

**Demo Mode.** If `NEXT_PUBLIC_PRIVY_APP_ID` or any contract address is unset, the same hook runs against simulated state (seeded pools, transfers and mandates). `useSplitVault().notice` says why, and which variables are missing. Set all five variables in `frontend/.env.local` to go live.

**Gasless setup (one time, in the Privy dashboard).** The code is ready, but sponsorship is configured on Privy's side: enable Google login, then Wallet infrastructure, Smart wallets, and add a Bundler URL and Paymaster URL for Base Sepolia (84532). Until then the app falls back to the plain embedded wallet (which needs a little Base Sepolia ETH) and `useSplitVault().notice` explains why.

## Secrets

`.env`, `.env.*` (except `.env.example`), `*.pem`, keystores, `broadcast/`, `cache/`, `out/`, `node_modules/` and `.next/` are git-ignored. Only `NEXT_PUBLIC_*` values reach the browser. Keep `DEMO_MERCHANT_PRIVATE_KEY` in backend server configuration only; the frontend server uses `INTERNAL_SERVICE_KEY` to forward authenticated requests. Never commit either secret.
