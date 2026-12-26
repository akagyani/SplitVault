# Contributing to SplitVault

Thank you for helping improve SplitVault, a Base Sepolia payment research prototype. Contributions that make the demo easier to understand, safer and more reliable are especially welcome.

Read the [code of conduct](CODE_OF_CONDUCT.md) and [security policy](SECURITY.md) before contributing. Project-owned contributions are licensed under the [MIT License](LICENSE). Submit only material you created or have permission to contribute under these terms, retain existing copyright and license notices, and identify third-party material and applicable licenses.

## Choose an issue

- Search existing issues and pull requests before starting.
- Report ordinary bugs using the bug report template, and propose enhancements using the feature request template.
- Discuss larger changes before implementing them.
- Report security vulnerabilities privately, following SECURITY.md. Never post credentials, wallet keys or exploitable details in a public issue.

### First contribution

Review the [starter issue backlog](docs/COMMUNITY_GROWTH.md#starter-issue-backlog) for scoped documentation and testing tasks. These are ideas, not assigned GitHub issues. Start with a reproducible problem in the [local demo walkthrough](docs/DEMO_WALKTHROUGH.md), ask the maintainers whether it is in scope, and confirm you hold contribution rights before submitting code. You do not need real funds or a live wallet for documentation or simulation tests.

## Local setup

Clone your fork or the repository and create a topic branch from the latest main.

```bash
git clone https://github.com/akagyani/SplitVault.git
cd SplitVault
git switch -c fix/short-description
```

Run the commands for the component you change, in separate terminals starting at the repository root.

### Frontend

Use Node.js 22 (the CI version) and npm.

```bash
cd SplitVault/frontend
npm ci
npm run dev
npm run lint
npx tsc --noEmit
npm run build
```

Open http://localhost:3000. The offline demo does not perform onchain transactions. For live Base Sepolia testing, follow the [deployment guide](SplitVault/README.md) and use disposable testnet accounts only.

### Backend

Use Python 3.12.

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
python -m pip install -e '.[dev]'
python -m pytest -v
```

On Windows PowerShell activate with `& .\.venv\Scripts\Activate.ps1`, or run `& .\.venv\Scripts\python.exe -m pytest -v`. See the [backend guide](backend/README.md).

### Solidity contracts

Install Foundry, then from the repository root:

```bash
cd SplitVault/contracts
forge install --no-git foundry-rs/forge-std@f3dae6e6ee381f25eb6a246f7da9b85c91a68219 OpenZeppelin/openzeppelin-contracts@cab19933c33c2ad1d4c7a84864a3601dddfd16f3
forge build
forge test -vvv
forge fmt --check
```

Install the pinned dependencies only when the local lib directory is missing the required libraries. Do not run deployment scripts as part of normal CI or testing.

## Pull requests

1. Keep changes focused and describe the problem and proposed solution.
2. Include regression tests for behavior changes. If a check cannot run, state why.
3. For UI changes, attach sanitized desktop and mobile screenshots where appropriate.
4. Run the relevant local checks and verify GitHub Actions after pushing.
5. Review `git diff --check` and inspect staged files before committing.
6. Link any relevant issues and call out migrations, environment changes or breaking behavior.

Use descriptive commits, for example `fix: reject invalid mandate amount` or `docs: clarify local setup`. Never commit .env files, credentials, generated caches, or real wallet keys.

## Review and maintenance

Maintainers may request revisions to preserve security, reliability and project scope. A passing test or CI build alone does not establish production readiness. Dependency upgrades affecting Privy, WalletConnect, Reown, web3 or Solidity require relevant regression and testnet integration checks before release.

The repository's roadmap is in [ROADMAP.md](ROADMAP.md).
