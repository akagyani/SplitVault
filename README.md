# SplitVault — programmable payments on Base Sepolia

**Split expenses. Stay in control.** Explore how friends can contribute their own shares to group escrow for shared expenses, cancel eligible pending transfers and cap recurring spending in a local simulation or on Base Sepolia.

[Try locally](#try-it-locally) · [Demo walkthrough](docs/DEMO_WALKTHROUGH.md) · [Architecture](#architecture) · [Contributor guide](CONTRIBUTING.md) · [Testnet readiness](PRODUCTION_READINESS.md)

[![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=nextdotjs)](SplitVault/frontend/)
[![Solidity](https://img.shields.io/badge/Solidity-Foundry-363636?logo=solidity)](SplitVault/contracts/)
[![Backend CI](https://github.com/akagyani/SplitVault/actions/workflows/backend-tests.yml/badge.svg)](https://github.com/akagyani/SplitVault/actions/workflows/backend-tests.yml)
[![Smart Contract CI](https://github.com/akagyani/SplitVault/actions/workflows/contracts-ci.yml/badge.svg)](https://github.com/akagyani/SplitVault/actions/workflows/contracts-ci.yml)
[![Frontend CI](https://github.com/akagyani/SplitVault/actions/workflows/frontend-ci.yml/badge.svg)](https://github.com/akagyani/SplitVault/actions/workflows/frontend-ci.yml)

> **Testnet research prototype.** The local demo is simulated. DemoUSDC is a mock token on Base Sepolia and has no cash value. Do not use real money or production credentials. The contracts have not been independently audited; no public deployment is claimed here.

![SplitVault brand illustration: group escrow, cancel pending transfers, set and revoke spending caps. Testnet prototype, no real funds.](docs/brand/social-preview.png)

Built for **CODE RELAY 5.0's Web3 track**, SplitVault explores a group-payment experience for shared meals, trips and similar expenses: instead of one friend advancing the whole bill, each participant can contribute a share to a common escrow pool. The pool settles when its funding target is reached; cancellation and refunds follow the contract rules. This is a payment prototype, not a travel-booking service or an integrated real-world merchant checkout.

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

Visit `http://localhost:3000`. With live configuration omitted, choose **Try the interactive demo** and then **Get $100 Demo Funds**. You don't need a wallet, API key or RPC endpoint for the simulation.

| Try this | Expected behavior in the local simulation |
|---|---|
| Group pool | Create a $20 pool with four splits; pay $5, cancel and claim a refund. |
| Reversible send | Send $10 to the demo friend, then undo before settlement. |
| Recurring payment | Set a $15 cap, simulate a charge and revoke the mandate. |

Use the [step-by-step demo walkthrough](docs/DEMO_WALKTHROUGH.md) for the matching receipt and mobile checks. **Demo mode is not an onchain transaction.** No downloadable release or hosted demo is asserted.

### Explore the contracts and API

To explore the Foundry contracts, open a separate terminal from the **repository root**:

```bash
cd SplitVault/contracts
# Only needed when the ignored lib/ dependencies are not already installed:
forge install --no-git foundry-rs/forge-std@f3dae6e6ee381f25eb6a246f7da9b85c91a68219 OpenZeppelin/openzeppelin-contracts@cab19933c33c2ad1d4c7a84864a3601dddfd16f3
forge build
forge test -vvv
forge fmt --check
```

These build, unit-test, fuzz, stateful invariant, and formatting checks run in Smart Contract CI for contract-related pushes to `main`, every pull request targeting `main`, and manual dispatch. They need no `.env`, RPC endpoint, wallet key, or API token; deployment scripts are not run by CI.

For backend development, from the **repository root**:

```bash
cd backend
python -m venv .venv
source .venv/bin/activate  # PowerShell: .\.venv\Scripts\Activate.ps1
python -m pip install -e '.[dev]'
python -m pytest -v
```

### Local PostgreSQL with Docker

Use the [backend Docker Compose guide](backend/README.md#option-3--docker-compose-local-postgresql)
to run PostgreSQL, migrations, the API and an optional Base Sepolia indexer.
The API exposes separate liveness and database-readiness probes. The Docker
smoke job in Backend CI checks the API and migrated shared database without
wallet keys or external RPC requests.
The API also provides structured request logs with response IDs and timings;
see the [operations guide](backend/OPERATIONS.md#request-correlation-and-structured-logs)
for diagnostics and log privacy limitations. Configurable
[API admission controls](backend/OPERATIONS.md#api-admission-control-and-request-limits)
bound per-process request rates and body size/time before authentication or
blockchain work; public deployments still need gateway-level protection.
The blockchain indexer commits each contract batch atomically and pauses
advancement on checkpoint divergence; see the
[indexer recovery runbook](backend/OPERATIONS.md#checkpoint-mismatch-or-incomplete-legacy-history)
for explicit testnet recovery and limitations.

### Backend read benchmarking

From `backend/`, run `python -m benchmarks.read_api` for an isolated synthetic
load test of six API routes. It reports latency percentiles, successful
throughput, errors and SQL statement counts without real credentials or
external RPC. See the [benchmark guide](backend/OPERATIONS.md#backend-read-api-benchmarking)
for reproducible workloads, the manual CI report, and performance limitations.

### Versioned backend release candidates

The manually dispatched [Backend Release Candidate](https://github.com/akagyani/SplitVault/actions/workflows/release-candidate.yml)
workflow packages smoke-tested API and indexer images with an exact source SHA,
version, migration revision, PostgreSQL digest and archive checksum. Follow the
[verification and rollback runbook](DEPLOYMENT.md#4-versioned-backend-release-candidates)
for a local testnet stack. It does not publish a release or deploy live services.

### Browser end-to-end tests

From `SplitVault/frontend`, after `npm ci`:

```bash
npx playwright install chromium
npm run test:e2e
```

The suite builds and starts a separate local demo server on port 3100 with live
wallet/contract configuration disabled. It checks wallet funding and receipts,
pool settlement/refunds, reversible payments, subscription charges/revocation,
and mobile keyboard navigation. It needs no secrets or testnet access. On Linux,
use `npx playwright install --with-deps chromium` if browser libraries are missing.
Do not run the tests concurrently with a development server using the same build directory.

See the detailed [frontend/contract deployment guide](SplitVault/README.md) and [backend guide](backend/README.md) for complete environment setup and testnet deployment steps.

## Architecture

```mermaid
flowchart LR
 U[Next.js UI] --> W[Privy wallet onboarding]
 U --> A[viem contract client]
 U --> P[Authenticated Next.js merchant route]
 P --> B[FastAPI backend and indexer]
 A --> C[Base Sepolia smart contracts]
 C --> G[Group escrow]
 C --> T[Time-buffered transfers]
 C --> R[Recurring allowances]
 B --> C
```

## Directory map

| Path | Purpose |
|---|---|
| [`SplitVault/contracts/src/`](SplitVault/contracts/src/) | DemoUSDC, GroupPoolEscrow, ReversibleTransfer and RecurringAllowance |
| [`SplitVault/contracts/test/`](SplitVault/contracts/test/) | Foundry tests |
| [`SplitVault/frontend/`](SplitVault/frontend/) | Next.js, TypeScript, Privy and viem interface |
| [`backend/`](backend/) | FastAPI service, persistence and indexer |
| [`SplitVault/README.md`](SplitVault/README.md) | Extended deployment instructions |

## Dedicated simulation preview

See the [local verification record and actual desktop/mobile screenshots](docs/DEMO_VERIFICATION.md). For a separately hosted or local simulation-only build, follow the [demo deployment and verification guide](docs/DEMO_DEPLOYMENT.md). Set the explicit build-time flag, omit live configuration and verify that the live merchant route is disabled. No backend or credentials are required; no public hosted demo is claimed.

## Live testnet configuration

For live Base Sepolia merchant simulation, configure the frontend's FastAPI adapter, the backend's Privy authentication and disposable demo merchant signer as described in the [deployment guide](SplitVault/README.md). A standalone frontend does not sign live merchant charges.

## Tests and reliability

Pull requests targeting `main` run three independent component checks: backend tests, pip-audit and Docker/PostgreSQL smoke tests, Foundry build/test/format, and frontend lint/typecheck/production build and Chromium browser tests. The Dependency Review workflow checks newly introduced high/critical dependency vulnerabilities. Dependency Review requires GitHub's dependency graph to be enabled.

Frontend development CI npm audit is report-only: review its logs and warnings separately, and address confirmed advisories before release. Dependabot is configured for weekly npm, Python, and GitHub Actions updates. Backend and frontend audits also run weekly. No wallet keys or live RPC configuration are required by these workflows. Check the latest GitHub Actions runs for actual results. For release assessment use the separate [strict release preflight and maintainer checklist](docs/RELEASE_GATE.md); this workflow does not publish or deploy anything.

## Security notes

See the [testnet readiness review](PRODUCTION_READINESS.md) for verified CI evidence, current security limitations and release gates. SplitVault is not production-ready.

- Never commit a deployer private key, merchant key, or `.env` file.
- Use a disposable Base Sepolia wallet for development.
- A configurable undo window is not a reversal guarantee once a transfer has settled.
- Gas sponsorship depends on correct Privy/paymaster configuration; do not promise gasless execution by default.
- Get independent contract/security review before any real-value deployment.

## Roadmap

See [ROADMAP.md](ROADMAP.md) for the prioritized reliability, security and testnet readiness plan. Changes are recorded in [CHANGELOG.md](CHANGELOG.md).

## Contributing

Bug reports, documentation improvements and reproducible testnet issues are welcome. Start with the [contribution guide](CONTRIBUTING.md), [first-contribution task drafts](docs/STARTER_ISSUES.md) and [code of conduct](CODE_OF_CONDUCT.md). Use our [security policy](SECURITY.md) for private vulnerability disclosure, rather than reporting vulnerabilities in public issues.

**License:** Project-owned software and associated documentation are available under the [MIT License](LICENSE). Preserve copyright and license notices. Third-party components, external assets and files with separate terms retain their applicable licenses. MIT licensing is not a claim of production safety or a permission to use other parties’ trademarks.

---

If this project helps you explore Web3 payment UX, consider starring it or opening an issue with specific feedback. Maintainers can use the [community launch checklist](docs/COMMUNITY_GROWTH.md) and [branding guide](docs/BRAND.md) after verifying release gates.
