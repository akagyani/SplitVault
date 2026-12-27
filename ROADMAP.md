# SplitVault roadmap

SplitVault explores programmable payments on Base Sepolia. Priorities emphasize testnet safety, reliability and contributor experience rather than new features for their own sake. This is a proposed plan, not a release promise.

## Immediate: security and CI

- [x] Add repository hygiene and secret ignore rules.
- [x] Require merchant authentication and verify subscription ownership.
- [x] Configure frontend, backend and contract CI plus Dependabot.
- [x] Publish a security disclosure policy.
- [x] Verify successful Dependency Review runs.
- [ ] Import, activate and verify the [proposed main branch protection](docs/BRANCH_PROTECTION.md) after explicit approval.
- [ ] Review GitHub security administration settings and verify eligible protections.
- [ ] Resolve current frontend dependency advisories with compatible updates ([Phase 21 registry recheck](docs/DEPENDENCY_REVIEW.md)).
- [ ] Review current tracked artifacts and full history; rotate any credentials that may previously have been exposed.
- [ ] Complete strict release preflight and record independent rights/security sign-off.
- [ ] Validate Privy-to-FastAPI merchant flows on Base Sepolia.

## Next: reliability and developer experience

- [x] Prevent duplicate concurrent merchant jobs with atomic database constraints.
- [x] Harden signer nonce handling and provide read-only reconciliation for submitted jobs.
- [ ] Validate shared signer contention and implement reviewed recovery/finality policy.
- [x] Make indexer projections transactional, detect divergence and document scoped testnet recovery.
- [ ] Verify reorg recovery and stale-receipt reconciliation on actual testnet.
- [x] Add regression tests for concurrent requests, failures and event replay.
- [x] Add onboarding, keyboard navigation and responsive demo improvements.
- [ ] Verify real-wallet accessibility and mobile error flows.
- [x] Add Docker smoke checks, performance benchmark, and versioned candidate tooling.
- [ ] Verify manual release candidate and live testnet deployment.
- [x] Document a reproducible local simulation walkthrough based on browser regression tests.
- [x] Capture and review sanitized screenshots from the local demo build; document source and limitations.
- [ ] Verify mobile toast placement and dismissal during action sequences.
- [x] Adopt MIT for project-owned software and documentation after maintainer confirmation of rights.
- [ ] Review license notices and artifact-specific distribution rights before release.

## Later: testnet adoption

- [ ] Add an indexed, paginated activity history.
- [ ] Publish a clear threat model and operational monitoring plan.
- [ ] Improve transaction status messaging and receipt export.
- [ ] Document deployment addresses and versioned testnet artifacts.
- [x] Prepare consistent branding, repository discovery metadata and a contributor/community launch plan.
- [x] Add a dedicated simulation build mode, disabled merchant route and verification guide.
- [ ] Apply and verify repository About/topics/social preview settings.
- [ ] Verify a hosted simulation; do not add an unverified homepage.
- [ ] Publish and review the three [starter issue drafts](docs/STARTER_ISSUES.md) after approval.
- [ ] Publish a first versioned testnet release after the readiness gates pass.

For the final review findings, evidence and launch gates, see [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md) and the [maintainer release checklist](docs/RELEASE_GATE.md).

## Not in scope for now

Mainnet or real-value deployments, custody of real funds, unverified gasless payment guarantees and unnecessary token launches. Independent contract review, dependency remediation, operational safeguards and integration tests are required before any real-value deployment.
