# SplitVault

**Split expenses. Stay in control.**

SplitVault is a Web3 payment prototype for friends who want to share the cost of meals, trips and group purchases without one person paying the entire bill upfront. Each participant can fund their own share of a common escrow pool. A fully funded pool pays its designated recipient; eligible contributors can claim refunds if the pool is cancelled or expires before funding.

[Try it locally](#try-it-locally) · [Demo walkthrough](docs/DEMO_WALKTHROUGH.md) · [Architecture](#architecture) · [Contribute](#contributing)

[![Frontend CI](https://github.com/akagyani/SplitVault/actions/workflows/frontend-ci.yml/badge.svg)](https://github.com/akagyani/SplitVault/actions/workflows/frontend-ci.yml)
[![Backend CI](https://github.com/akagyani/SplitVault/actions/workflows/backend-tests.yml/badge.svg)](https://github.com/akagyani/SplitVault/actions/workflows/backend-tests.yml)
[![Smart Contract CI](https://github.com/akagyani/SplitVault/actions/workflows/contracts-ci.yml/badge.svg)](https://github.com/akagyani/SplitVault/actions/workflows/contracts-ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

![SplitVault landing page in the local simulation, showing an example group pool and undo window.](docs/screenshots/landing-desktop.png)

*Actual local-demo screenshot from the [verified preview](docs/DEMO_VERIFICATION.md). Example payments are simulated, not onchain transactions.*

> **Testnet research prototype:** Built for Base Sepolia, with an interactive local simulation. DemoUSDC is a mock token with no cash value. No verified hosted demo, real-world booking/merchant integration, independent security audit or production-readiness claim is made. Do not use real funds or production credentials.

## Why SplitVault?

Imagine four friends planning a $200 trip. Instead of one friend paying $200 and chasing the others for reimbursement, each contributes $50 toward the group escrow. Once the target is funded, the pool pays its designated recipient. If the pool is cancelled or expires before funding, eligible contributors can claim refunds under the contract rules.

This is the payment experience SplitVault explores. It does not book travel, settle real restaurant bills or automatically collect money from friends.

## Features

| Feature | What you can explore |
| --- | --- |
| **Group expense escrow** | Create a funding target, contribute a share, track progress and claim eligible refunds for cancelled or expired pools. |
| **Reversible transfers** | Cancel an eligible pending transfer during its undo window; finalized transfers cannot be undone through this feature. |
| **Recurring spending caps** | Set a spending limit per period and revoke future payment permissions. Revocation does not reverse past charges. |
| **Embedded wallets** | Explore Privy wallet onboarding in a configured testnet environment. |
| **Receipts and history** | Inspect recorded payments and distinguish simulated receipts from testnet transactions. |
| **Credential-free simulation** | Explore the main payment flows without connecting a wallet, sending real funds or configuring an RPC endpoint. |

[Group pool screenshot](docs/screenshots/group-pool-desktop.png) · [Mobile undo screenshot](docs/screenshots/undo-mobile.png) · [Demo verification](docs/DEMO_VERIFICATION.md)

## Try it locally

**Requirements:** Node.js 22 (CI version), npm and Git. Use a fresh checkout without live wallet, backend or contract environment variables.

```bash
git clone https://github.com/akagyani/SplitVault.git
cd SplitVault/SplitVault/frontend
npm ci
npm run dev
```

1. Open [http://localhost:3000](http://localhost:3000).
2. Confirm the header displays **Local demo**.
3. Choose **Try the interactive demo**.
4. Get **$100 Demo Funds** (simulated balance, no cash value).

If live sign-in is offered, stop and check the local configuration.

| Try this | Expected result |
| --- | --- |
| Group pool | Create a $20 pool with four shares; pay $5, cancel and claim a simulated refund. |
| Reversible send | Send $10 to the demo friend, then undo before settlement. |
| Recurring payment | Set a $15 cap, simulate a charge and revoke the mandate. |

See the [full walkthrough](docs/DEMO_WALKTHROUGH.md) for reproducible payment, receipt and accessibility steps.

### Dedicated simulation preview

To build an isolated, simulation-only production preview with the live merchant endpoint disabled, use the explicit build-time flag and verifier in the [demo deployment guide](docs/DEMO_DEPLOYMENT.md). No backend, wallet or RPC is needed for this preview. A public deployment remains subject to the documented release gates.

## Architecture

```mermaid
flowchart LR
    user[User] --> ui[Next.js frontend]
    ui -->|Simulation mode| demo[Local simulation]
    ui -->|Testnet mode| wallet[Privy embedded wallet]
    ui -->|Testnet mode| client[viem contract client]
    ui -->|Testnet mode| adapter[Authenticated Next.js merchant adapter]
    adapter --> api[FastAPI backend]
    api --> db[(PostgreSQL)]
    worker[Indexer] --> db
    worker --> chain[Base Sepolia contracts]
    api --> chain
    client --> chain
    chain --> pool[GroupPoolEscrow]
    chain --> undo[ReversibleTransfer]
    chain --> cap[RecurringAllowance]
```

The simulation runs independently of testnet services. On testnet, contracts enforce payment rules and the backend handles authenticated operations, persistence and blockchain projections.

| Layer | Technology |
| --- | --- |
| Frontend | Next.js 15, React 19, TypeScript, Tailwind CSS 4 |
| Wallet and chain client | Privy, viem |
| Backend | FastAPI, Python, SQLAlchemy, Alembic |
| Database | PostgreSQL; SQLite used in isolated tests |
| Contracts | Solidity, OpenZeppelin, Foundry, Base Sepolia |
| Quality and operations | GitHub Actions, pytest, Playwright, Docker Compose |

## Directory map

| Path | Purpose |
| --- | --- |
| [`SplitVault/frontend/`](SplitVault/frontend/) | Web application, local simulation and merchant API adapter |
| [`SplitVault/contracts/`](SplitVault/contracts/) | Token and payment contracts, tests and deployment scripts |
| [`backend/`](backend/) | FastAPI, migrations, indexer and operational tools |
| [`docs/`](docs/) | Demo, branding, governance and release guidance |
| [`.github/`](.github/) | CI workflows, Dependabot and contribution templates |

## Development and tests

### Browser end-to-end tests

From `SplitVault/frontend`, after installing locked dependencies:

```bash
npm run lint
npx tsc --noEmit
npm run build
npx playwright install chromium
npm run test:e2e
```

Playwright uses an isolated simulation server on port 3100. On Linux, install browser dependencies if necessary with `npx playwright install --with-deps chromium`. Do not run a concurrent dev server using the same build directory.

### Backend

From the repository root, with Python 3.12:

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
python -m pip install -e '.[dev]'
python -m pytest -v
```

On Windows PowerShell, replace the activation line with `.\.venv\Scripts\Activate.ps1`.

For a local PostgreSQL stack, follow the [Docker Compose guide](backend/README.md#option-3--docker-compose-local-postgresql). The backend guides cover liveness/readiness, migrations, request correlation, admission controls, indexer recovery and [isolated read benchmarks](backend/OPERATIONS.md#backend-read-api-benchmarking).

### Smart contracts

From the repository root, with Foundry installed:

```bash
cd SplitVault/contracts
# Install pinned libraries only if the ignored lib/ dependencies are absent.
forge install --no-git foundry-rs/forge-std@f3dae6e6ee381f25eb6a246f7da9b85c91a68219 OpenZeppelin/openzeppelin-contracts@cab19933c33c2ad1d4c7a84864a3601dddfd16f3
forge build
forge test -vvv
forge fmt --check
```

The contract suite includes unit, fuzz and stateful invariant tests. No live RPC, wallet keys or deployment is needed for these checks.

## Documentation

| Guide | What's inside |
| --- | --- |
| [Demo walkthrough](docs/DEMO_WALKTHROUGH.md) | Step-by-step simulated payments |
| [Demo deployment](docs/DEMO_DEPLOYMENT.md) | Isolated build, preview verification and testnet acceptance |
| [Frontend and contract setup](SplitVault/README.md) | Live testnet configuration and contract deployment |
| [Backend setup](backend/README.md) | API, database and worker environment |
| [Operations](backend/OPERATIONS.md) | Diagnostics, recovery and benchmarking |
| [Deployment runbook](DEPLOYMENT.md) | Versioned backend candidates and rollback |
| [Roadmap](ROADMAP.md) / [Changelog](CHANGELOG.md) | Priorities and recorded changes |

## Tests and reliability

Every PR targeting `main` runs the backend, Docker/PostgreSQL, frontend, smart-contract and Dependency Review checks. Main branch protection requires the five CI jobs before merging. Check the [latest Actions results](https://github.com/akagyani/SplitVault/actions) rather than treating configured workflows as proof that a build passed.

Dependabot is configured. Frontend development npm audits are report-only; the existing upstream wallet SDK advisory is tracked in [issue #20](https://github.com/akagyani/SplitVault/issues/20). The separate strict [release preflight and maintainer checklist](docs/RELEASE_GATE.md) do not publish or deploy a release.

## Security notes

- Use the local simulation or disposable Base Sepolia credentials only.
- Never commit environment secrets, deployer or merchant private keys.
- Gas sponsorship depends on proper configuration; it is not guaranteed.
- No independent security audit or real-value deployment approval has been completed.

See [testnet readiness](PRODUCTION_READINESS.md) for evidence, limitations and outstanding gates. Report potential vulnerabilities privately via [SECURITY.md](SECURITY.md).

## Contributing

SplitVault welcomes focused documentation, accessibility, testing and reproducible bug-fix contributions.

1. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md).
2. Browse [open issues](https://github.com/akagyani/SplitVault/issues) or the [starter-task drafts](docs/STARTER_ISSUES.md).
3. Fork the repository, create a branch, test the change and submit a pull request.

Please use fictional inputs and never publish sensitive logs, tokens or wallet details.

## License

Project-owned software and documentation are available under the [MIT License](LICENSE). Retain notices; third-party components and separately licensed assets keep their terms. The license does not imply production safety or grant trademark rights.

---

Originally built for **CODE RELAY 5.0's Web3 track**.

If SplitVault helps you explore more thoughtful payment experiences, consider starring the repository or sharing constructive feedback.
