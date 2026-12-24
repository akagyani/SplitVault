# SplitVault — programmable payments on Base Sepolia

**Explore group escrow, undoable transfers, and recurring allowances using testnet tokens and a familiar web interface.**

[![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=nextdotjs)](SplitVault/frontend/)
[![Solidity](https://img.shields.io/badge/Solidity-Foundry-363636?logo=solidity)](SplitVault/contracts/)
[![Backend CI](https://github.com/akagyani/SplitVault/actions/workflows/backend-tests.yml/badge.svg)](https://github.com/akagyani/SplitVault/actions/workflows/backend-tests.yml)
[![Smart Contract CI](https://github.com/akagyani/SplitVault/actions/workflows/contracts-ci.yml/badge.svg)](https://github.com/akagyani/SplitVault/actions/workflows/contracts-ci.yml)
[![Frontend CI](https://github.com/akagyani/SplitVault/actions/workflows/frontend-ci.yml/badge.svg)](https://github.com/akagyani/SplitVault/actions/workflows/frontend-ci.yml)

SplitVault was built for **CODE RELAY 5.0's Web3 track**. The prototype demonstrates what payment experiences can look like when programmable smart contracts handle escrow and allowances while embedded wallets lower onboarding friction.

> **Testnet research prototype.** DemoUSDC is a mock token on Base Sepolia and has no cash value. Do not use real money or production credentials. Contracts are not represented here as independently audited or production-ready.

## Features

- **Group escrow pools:** collect contributions for a shared payment; settle if the target is reached, otherwise allow refunds according to contract rules.
- **Reversible testnet transfers:** place a transfer in a time-limited buffer so a sender can cancel before settlement.
- **Recurring mandates:** define per-period limits and revoke future payment permissions.
- **Embedded-wallet onboarding:** the frontend integrates Privy and offers a simulated demo fallback when live settings are missing.
- **Transaction receipts:** inspect testnet transaction details in the UI.

## Try it locally

**Requirements:** Node.js 22 (the CI version), npm, and Foundry if running or deploying contracts. For full testnet interaction, configure Privy and Base Sepolia RPC endpoints.

```bash
git clone https://github.com/akagyani/SplitVault.git
cd SplitVault/SplitVault/frontend
npm ci
npm run dev
```

Visit `http://localhost:3000`. With required live configuration omitted, the frontend is documented to use a simulated demo mode. **Demo mode is not an onchain transaction.**

To explore the Foundry contracts:

```bash
cd SplitVault/contracts
# Only needed when the ignored lib/ dependencies are not already installed:
forge install --no-git foundry-rs/forge-std@f3dae6e6ee381f25eb6a246f7da9b85c91a68219 OpenZeppelin/openzeppelin-contracts@cab19933c33c2ad1d4c7a84864a3601dddfd16f3
forge build
forge test -vvv
forge fmt --check
```

These build, unit-test, and formatting checks run in Smart Contract CI for contract-related pushes to `main`, every pull request targeting `main`, and manual dispatch. They need no `.env`, RPC endpoint, wallet key, or API token; deployment scripts are not run by CI.

For backend development, from the **repository root**:

```bash
cd backend
python -m venv .venv
source .venv/bin/activate  # Windows: .venv\\Scripts\\activate
python -m pip install -e '.[dev]'
python -m pytest -v
```

See the detailed [frontend/contract deployment guide](SplitVault/README.md) and [backend guide](backend/README.md) for complete environment setup and testnet deployment steps.

## Architecture

```mermaid
flowchart LR
 U[Next.js UI] --> W[Privy wallet onboarding]
 U --> A[viem contract client]
 A --> C[Base Sepolia smart contracts]
 C --> G[Group escrow]
 C --> T[Time-buffered transfers]
 C --> R[Recurring allowances]
 B[FastAPI backend and indexer] --> C
```

## Directory map

| Path | Purpose |
|---|---|
| [`SplitVault/contracts/src/`](SplitVault/contracts/src/) | DemoUSDC, GroupPoolEscrow, ReversibleTransfer and RecurringAllowance |
| [`SplitVault/contracts/test/`](SplitVault/contracts/test/) | Foundry tests |
| [`SplitVault/frontend/`](SplitVault/frontend/) | Next.js, TypeScript, Privy and viem interface |
| [`backend/`](backend/) | FastAPI service, persistence and indexer |
| [`SplitVault/README.md`](SplitVault/README.md) | Extended deployment instructions |

## Preview

![SplitVault app — replace with an actual screenshot](docs/screenshots/overview.png)

*Placeholder: capture and commit a real screenshot at this path, or remove this image line until one is available.*

**Live demo:** Add a validated public demo URL here after confirming authentication, network, faucets and safety messaging work for first-time visitors.

## Tests and reliability

Pull requests targeting `main` run three independent component checks: backend tests and pip-audit, Foundry build/test/format, and frontend lint/typecheck/production build. The Dependency Review workflow checks newly introduced high/critical dependency vulnerabilities. Dependency Review requires GitHub's dependency graph to be enabled.

Frontend npm audit is initially report-only: review its logs and warnings separately, and address confirmed advisories before release. Dependabot is configured for weekly npm, Python, and GitHub Actions updates. Backend and frontend audits also run weekly. No wallet keys or live RPC configuration are required by these workflows. Check the latest GitHub Actions runs for actual results.

## Security notes

- Never commit a deployer private key, merchant key, or `.env` file.
- Use a disposable Base Sepolia wallet for development.
- A configurable undo window is not a reversal guarantee once a transfer has settled.
- Gas sponsorship depends on correct Privy/paymaster configuration; do not promise gasless execution by default.
- Get independent contract/security review before any real-value deployment.

## Roadmap

- [ ] Publish verified public demo and screenshots.
- [x] Configure frontend build CI and dependency review.
- [ ] Triage frontend dependency audit findings and enforce the audit gate.
- [ ] Publish testnet contract addresses, deployment reproducibility and a demo walkthrough.
- [ ] Add wallet/provider integration tests and accessible error states.
- [ ] Provide contribution guidelines, issue templates and explicit licensing.

## Contributing

Bug reports, documentation improvements and reproducible testnet issues are welcome. Include the testnet chain, contract addresses (public only) and steps to reproduce; never share wallet seed phrases or private keys.

---

If this project helps you explore Web3 payment UX, consider starring it and opening an issue with feedback.
