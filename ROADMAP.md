# SplitVault roadmap

SplitVault explores programmable payments on Base Sepolia. Priorities emphasize testnet safety, reliability and contributor experience rather than new features for their own sake. This is a proposed plan, not a release promise.

## Immediate: security and CI

- [x] Add repository hygiene and secret ignore rules.
- [x] Require merchant authentication and verify subscription ownership.
- [x] Configure frontend, backend and contract CI plus Dependabot.
- [x] Publish a security disclosure policy.
- [ ] Verify successful Dependency Review runs and enable required checks.
- [ ] Resolve current frontend dependency advisories with compatible updates.
- [ ] Rotate any credentials that may previously have been exposed.
- [ ] Validate Privy-to-FastAPI merchant flows on Base Sepolia.

## Next: reliability and developer experience

- [ ] Prevent duplicate concurrent merchant jobs with atomic database constraints.
- [ ] Harden signer nonce handling and persistent recovery of submitted jobs.
- [ ] Correct indexer reorganization handling and transactional projection updates.
- [ ] Add regression tests for concurrent requests, failures and event replay.
- [ ] Improve wallet error and empty states, keyboard navigation and mobile usability.
- [ ] Verify reproducible installation and testnet deployment instructions.
- [ ] Publish sanitized screenshots and a reproducible demo walkthrough.
- [ ] Agree on repository-wide licensing and existing contributor permissions.

## Later: testnet adoption

- [ ] Add an indexed, paginated activity history.
- [ ] Publish a clear threat model and operational monitoring plan.
- [ ] Improve transaction status messaging and receipt export.
- [ ] Document deployment addresses and versioned testnet artifacts.
- [ ] Invite and review small community contributions.

## Not in scope for now

Mainnet or real-value deployments, custody of real funds, unverified gasless payment guarantees and unnecessary token launches. Independent contract review, dependency remediation, operational safeguards and integration tests are required before any real-value deployment.
