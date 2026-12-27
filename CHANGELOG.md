# Changelog

Notable repository changes are recorded here. SplitVault is a testnet research prototype; entries below are not claims of a production release or an independent security audit.

## Unreleased

### Added
- Importable disabled-by-default main branch ruleset with five observed GitHub Actions check contexts, plus three scoped starter issue drafts.
- MIT license for project-owned software and documentation, with third-party notices retained.
- Maintainer-approved branch protection proposal and wallet SDK advisory recheck; neither changes repository settings nor resolves the advisory.
- Manual, non-publishing strict release preflight, distribution metadata check, maintainer release checklist and draft prerelease notes.
- Explicit demo-only frontend build, rejected live configuration, disabled merchant adapter, preview verifier and opt-in screenshot capture.
- Local simulation walkthrough, contributor starter-task backlog, maintainer growth plan and branded social preview (not an actual UI screenshot).
- Isolated Docker/PostgreSQL smoke tests, structured request logs and API admission controls.
- Merchant reservation/reconciliation safeguards and atomic indexer batches with scoped testnet recovery.
- Isolated API read benchmark, query-count regression tests and manual benchmark workflow.
- Manual backend release-candidate workflow, versioned image manifest verifier and testnet deployment runbook.
- Repository-level ignore rules for environment secrets and generated artifacts.
- Foundry build, test and formatting CI.
- Frontend lint, TypeScript and production build CI.
- GitHub Dependency Review workflow and weekly Dependabot configuration.
- Security disclosure policy, contribution guide, code of conduct and project templates.

### Changed
- README foregrounds testnet-only positioning, no-credential demo paths and contributor navigation.
- Sensitive API mutations refresh verified wallets; read caching and unknown-key refresh are bounded.
- Transaction-hash checks refuse unconfigured contract sets; demo merchant signing and broadcast are explicitly limited to Base Sepolia (84532).
- Added the testnet readiness review with unclosed release gates and verified CI evidence.
- Authenticated read routes skip an unused post-commit identity reload while preserving wallet synchronization.
- Merchant demo requests now require a verified Privy session and subscription ownership.
- Live merchant signing is handled by the authenticated FastAPI service; standalone frontend live signing is disabled.
- Merchant rate-limit and idempotency records use authenticated caller identity.
- All component CI checks run on pull requests targeting main.

### Removed
- Previously identified raw development Anvil log from the current release tree (not from history).
- Tracked Python bytecode, cache files and generated package metadata.
- The broken README screenshot placeholder.

### Known limitations
- Dependency Review passes on reviewed PRs; the existing Zod advisory remains a release blocker.
- Live Privy/FastAPI testnet integration and concurrent payment handling still need validation.
- The contracts have not been independently audited.
