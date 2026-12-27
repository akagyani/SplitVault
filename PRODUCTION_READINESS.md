# SplitVault — testnet readiness review

**Latest review:** 27 December 2026 (Phase 22)
**Audited branch:** `main`
**Audited commit:** [67d890da196fb0984d1af2ccd9fb6ed413931ec8](https://github.com/akagyani/SplitVault/commit/67d890da196fb0984d1af2ccd9fb6ed413931ec8)
**Phase 20 baseline:** [09fb9205da5176820680a6bc55902669981bfb04](https://github.com/akagyani/SplitVault/commit/09fb9205da5176820680a6bc55902669981bfb04)
**Earlier Phase 17 baseline:** [35eb11d067b57436f5e820d60fab9b4147bec575](https://github.com/akagyani/SplitVault/commit/35eb11d067b57436f5e820d60fab9b4147bec575)
**Assessment:** engineering review of the current repository, **not an independent security audit or production certification**.

## Decision

SplitVault is a testnet research prototype. The current source and CI support
local development and isolated simulated demos. An invitation-only Base Sepolia
trial is conditional on the release gates below. **Do not use real funds, mainnet
deployments, or production credentials.** Do not publicly launch as a
security-audited, production-ready payment protocol.

## Phase 22 — repository governance and discoverability

Phase 21 merged through [PR #37](https://github.com/akagyani/SplitVault/pull/37).
All four PR workflows (five GitHub Actions jobs) passed; see [backend](https://github.com/akagyani/SplitVault/actions/runs/51967516318),
[contracts](https://github.com/akagyani/SplitVault/actions/runs/51967516323),
[frontend](https://github.com/akagyani/SplitVault/actions/runs/51967516371)
and [Dependency Review](https://github.com/akagyani/SplitVault/actions/runs/51967516347).
Frontend logged 13 browser tests passed, one optional capture skipped and ten
high-severity entries through the existing Zod dependency chain. GitHub
recognized MIT licensing, but main remained unprotected, zero rulesets
were configured, and the repository had one star, zero forks, zero topics,
an empty homepage and no published releases. Admin-only security switch and
social-preview settings could not be verified; the direct settings page was
unavailable in a signed-out browser.

The updated [brand plan](docs/BRAND.md) foregrounds group expense payments;
a [ruleset template](docs/BRANCH_PROTECTION.md) records five exact verified
job contexts and the GitHub Actions source. Three [starter issues](docs/STARTER_ISSUES.md)
are drafted, not published. No settings change, release, hosted preview or
issue publication occurred during preparation. Issue #20 remains open; no
manual release preflight was observed for this audited SHA.

**Updated qualitative score: 75/100** on the merged Phase 21 baseline.
Open-source readiness increases from 2/5 to 4/5 because the MIT license is
recognized and contributor/governance materials exist. The other scores
from the Phase 20 table below are unchanged; prepared but unapplied
discovery settings and rules do not earn additional points. This remains a
testnet research prototype, not an independent security audit or approval
to distribute a live payment service.

## Phase 21 — licensing and release blocker follow-up (historical)

The audited Phase 21 starting point is [main at 88672712ee4b89a4fd30b8fd454553cbed29d121](https://github.com/akagyani/SplitVault/commit/88672712ee4b89a4fd30b8fd454553cbed29d121), the merge of [Phase 20 PR #36](https://github.com/akagyani/SplitVault/pull/36). All four PR workflows completed successfully: [backend](https://github.com/akagyani/SplitVault/actions/runs/51966457983), [contracts](https://github.com/akagyani/SplitVault/actions/runs/51966457903), [frontend](https://github.com/akagyani/SplitVault/actions/runs/51966457901) and [Dependency Review](https://github.com/akagyani/SplitVault/actions/runs/51966457937). The backend metadata unit-test step passed. Frontend CI reported 13 browser tests passed, one optional capture skipped, and ten high-severity npm dependency-chain entries for the existing Zod advisory. No manual preflight or backend candidate run was observed for the new main commit.

The maintainer confirmed that the relevant rights holders approve MIT licensing for project-owned software and associated documentation. The [MIT License](LICENSE), updated contribution terms and [proposed PR-only branch protection](docs/BRANCH_PROTECTION.md) are prepared together. Actual repository rules, release publication and hosted deployment remain unapproved and unchanged. The collective copyright notice identifies SplitVault contributors; individual and third-party notices remain applicable.

The [wallet SDK registry recheck](docs/DEPENDENCY_REVIEW.md) confirms that the obvious current upstream upgrades still do not demonstrate a patched Zod dependency chain. Keep issue #20 open and preserve strict release audits. The named historical raw log is verified absent from the merged Phase 20 tree; a full history scan remains unverified because the authorized Git clone attempt failed TLS verification. No bypass or secret exposure was attempted.

The historical Phase 20 score below did not count the licensing change. The Phase 22 review above records its verified merge and revised score. The release decision remains blocked by the existing advisory, real testnet validation, artifact/rights review, branch-rule verification and other applicable gates.

## Phase 20 — go/no-go review (historical baseline)

The merged Phase 19 [PR #35](https://github.com/akagyani/SplitVault/pull/35)
contains the dedicated simulation build. The PR head was
`7770caa00524977f9f2f92415e996ea3db3a790c`; main is now the audited
Phase 20 baseline SHA in the header. The four PR workflows (five jobs) completed successfully.
The main push triggered Frontend CI, which also completed successfully; it
did not rerun every component because push filters apply. The logs establish:

| Evidence | Observed result | Source |
| --- | --- | --- |
| Backend suite | 137 passed, 1 skipped, 8 warnings; pip-audit reported no known vulnerabilities for the resolved environment | [Backend run](https://github.com/akagyani/SplitVault/actions/runs/51964808418) |
| PostgreSQL/Docker | Migrations, readiness/liveness, non-root runtime, worker isolation and outage smoke passed | [Backend run](https://github.com/akagyani/SplitVault/actions/runs/51964808418) |
| Solidity | 89 passed, 0 failed, 0 skipped across seven suites; build and formatting passed | [Contracts run](https://github.com/akagyani/SplitVault/actions/runs/51964808459) |
| Node 22 frontend | 13 passed, 1 skipped (optional capture); lint, types and production build passed | [PR run](https://github.com/akagyani/SplitVault/actions/runs/51964808455), [main push](https://github.com/akagyani/SplitVault/actions/runs/51965069167) |
| Local demo capture | 14 passed including optional capture; reviewed desktop/mobile screenshots, deliberate config rejection and built merchant-route denial | [Local verification record](docs/DEMO_VERIFICATION.md) |
| Dependency change review | Passed | [Dependency Review](https://github.com/akagyani/SplitVault/actions/runs/51964808434) |
| Existing npm advisory | High-severity Zod advisory GHSA-mrhx-c7xc-m3w5; ten high-severity dependency-chain entries on both PR and main; report-only | [main push audit log](https://github.com/akagyani/SplitVault/actions/runs/51965069167), [open issue #20](https://github.com/akagyani/SplitVault/issues/20) |
| Manual candidate/preflight | No manual workflow run found for audited main; Phase 20 strict preflight is proposed and unexecuted on GitHub | [release gate](docs/RELEASE_GATE.md) |

Repository metadata confirms main is public and the connected maintainer has
admin access. A root LICENSE or common alternate filename was not found at
the audited SHA; the earlier MIT SPDX declaration remains file-specific.
The historical raw Anvil log is still tracked at this SHA; its previous
review identified development-key material, but values were not retrieved or
included in this review. The proposed change removes that named file from
the current tree only. Full-history scanning, credential rotation if
necessary, and review of other artifacts remain mandatory.

Current branch protection, topics, homepage, stars/forks and published
release inventory could not be refreshed through the available metadata
connector; the repository browser navigation timed out. Earlier Phase 17/18
observations are historical, not confirmed current values. No license decision,
rule settings, tags, deployment, audit suppression or public launch were made.

**Current verdict:** verified local simulation; no public distribution or
hosted/live-testnet launch approval. A manual, strict dependency and mechanical
metadata preflight, a maintainer release checklist and draft release notes are
proposed. A strict preflight is not a substitute for human sign-off, live
integration or independent review; it is not a required development PR check.
See [the release gate](docs/RELEASE_GATE.md) for precise next actions.

## Historical qualitative score — Phase 20 baseline

The same 100-point rubric is used; this reflects post-Phase 17 hardening and
Phase 19 verified simulation, not proposed Phase 20 changes.

| Criterion | Score | Evidence and limitation |
| --- | ---: | --- |
| Code quality | 12/15 | Modular typed services and tests; receipt provenance remains incomplete. |
| Architecture/scalability | 8/10 | Independent indexer/API and transactional projections; distributed gateway controls and recovery unverified. |
| Security | 8/15 | Phase 17 authorization/chain checks and Phase 19 simulation isolation are merged; existing npm finding, raw historical log, no independent audit. |
| Performance | 6/10 | Synthetic read benchmark and query improvements; no representative production load results. |
| Testing/reliability | 9/10 | Verified backend, Solidity, Docker and Chromium regression runs; live integration skipped. |
| Documentation | 9/10 | Reviewed walkthrough, screenshots, deployment and operations guides; no verified live deployment. |
| DevOps/readiness | 8/10 | Pinned workflows, audit, candidate packaging and smoke coverage; main rules and candidate execution not established. |
| Developer experience | 4/5 | Demo without credentials, quickstart, Compose and tests; live setup and mobile toast follow-up remain. |
| Open-source readiness | 2/5 | Governance and contribution guides; no repository-wide license. |
| Innovation/usefulness | 4/5 | Combined group escrow, reversible sends and recurring limits; use-case fit not market-validated. |
| Discoverability/growth | 3/5 | Branding and launch materials prepared; current metrics/settings unverified. |
| **Total** | **73/100** | **Capable testnet research prototype; not production-ready.** |

Compared with the previous 71/100 Phase 17 baseline, security and
documentation gain one point each. The score is a subjective engineering
assessment, not an independent audit, claim of adoption or security guarantee.

## Historical Phase 17 review

The following findings, references and original score refer to the earlier
Phase 17 baseline. They are preserved for traceability; the subsequent merged
changes addressed the four Phase 17 findings. The remaining gates below still
need the specific closure evidence unless updated above.

## Evidence from Phase 16

The approved Phase 16 PR commit `ab0d085fde27f5e13ef82b6ecfbf7433150afc18`
is an ancestor of the audited main commit. The four following PR workflows
completed successfully for that source change. The backend push workflow
also passed on the audited main commit.

| Check | Observed result | Evidence |
| --- | --- | --- |
| Backend pytest | 127 passed, 1 skipped, 8 warnings | [Backend CI run 45](https://github.com/akagyani/SplitVault/actions/runs/51901192271) |
| Python dependency audit | No known vulnerabilities reported in the CI-resolved environment | [Backend CI run 45](https://github.com/akagyani/SplitVault/actions/runs/51901192271) |
| Docker/PostgreSQL | Migration, readiness, worker secret isolation, database-outage and release overlay smoke checks passed | [Backend CI run 45](https://github.com/akagyani/SplitVault/actions/runs/51901192271) |
| Foundry | 89 tests across seven suites passed; build and formatting succeeded | [Contract CI run 39](https://github.com/akagyani/SplitVault/actions/runs/51901192249) |
| Frontend | Lint, TypeScript, production build and 10 browser tests passed | [Frontend CI run 38](https://github.com/akagyani/SplitVault/actions/runs/51901192246) |
| npm audit | 10 high-severity entries reported through a dependency chain; report-only audit | [Frontend CI run 38](https://github.com/akagyani/SplitVault/actions/runs/51901192246) |
| Dependency Review | Succeeded on the PR; this checks dependency changes, not all existing vulnerabilities | [Dependency Review run 31](https://github.com/akagyani/SplitVault/actions/runs/51901192399) |
| Audited main | Backend push run succeeded | [Backend CI run 46](https://github.com/akagyani/SplitVault/actions/runs/51901486633) |
| Candidate export | Workflow exists, but no manual run for the audited main commit was found | [Release candidate workflow](https://github.com/akagyani/SplitVault/actions/workflows/release-candidate.yml) |

Phase 15's earlier isolated benchmark served 900/900 synthetic read requests
successfully and measured two rather than three SQL SELECTs on the affected
steady-state authenticated read routes. These were in-process SQLite results,
not a production PostgreSQL load or network capacity measurement.

## Verified findings addressed by Phase 17

Path and line references below refer to the audited main commit, before
the changes in this review. The fixes are implemented and regression-tested
in the proposed change. Local backend pytest completed with 137 passed, 1 skipped,
and 8 warnings in 15.05 seconds. GitHub CI must still verify the change itself.

| ID / severity | Evidence and impact | Proposed change / acceptance |
| --- | --- | --- |
| S17-01 High | `backend/app/services/auth/privy_service.py:115–120,168–176` cached wallet ownership for 300 seconds. `backend/app/api/dependencies.py:77,133–139` used cached identity even for sensitive state-changing requests. An unlinked wallet may remain represented in cached authorization. | Sensitive authenticated mutations and merchant calls now fetch current wallet ownership with no stale-cache fallback. Read cache is limited to 2,048 entries with a 60-second TTL; regression tests cover unlink, provider outage and eviction. |
| S17-02 Medium | `backend/app/services/auth/privy_service.py:84–94` forced a JWKS refresh whenever an unknown key identifier was present. Extra upstream calls could increase authentication pressure under invalid-token traffic. | Coalesce JWKS fetches with an async lock, throttle forced refresh to one per 30 seconds per service instance, reject unsupported algorithms and oversized headers/tokens before fetch. Unknown keys still fail verification; legitimate key rotation may experience a brief retry delay. |
| S17-03 Medium | `backend/app/services/blockchain/contracts.py:202–221` returned true for a successful transaction when no SplitVault contract address was configured. | Reject unconfigured hashes before RPC and reject reverted/unrelated transactions. This checks a successful known-contract interaction, **not** complete receipt ownership or amount semantics. |
| S17-04 High | `backend/app/services/merchant/merchant_service.py:54–77` and `backend/app/services/blockchain/contracts.py:263–303` used the configurable chain ID; matching an RPC to configuration alone was not an explicit Base Sepolia restriction for signing. | Demo charge, signing and broadcasting now refuse any configured chain ID other than 84532 before DB/RPC/signing work. Local Anvil signing demos must use chain ID 84532. This is a defense-in-depth control, not a substitute for safe key handling or trusted RPC. |

## Remaining release blockers

| Priority | Verified gap and affected path | Required evidence to close |
| --- | --- | --- |
| P0 | **Frontend dependency advisory.** `SplitVault/frontend/package-lock.json` resolves `@privy-io/react-auth@3.53.1`, `@reown/appkit-wallet@1.8.19` (requires `zod@3.22.4`), and root `zod@3.22.4`. CI reports [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), a high-severity memory-consumption issue. Ten npm entries reflect the dependency chain, not ten independently proven exploitable bugs. | Obtain an upstream compatible fix; validate the SDK peer/dependency tree and a fresh lockfile; run npm audit, production build, lint, browser tests and actual wallet login/connect/sign flows. Do not force a Zod major override or downgrade Privy simply to turn the audit green. No application exploitability determination was made. |
| P0 | **No independent contract review.** `SplitVault/contracts/src/`: permission checks, bounded parameters, SafeERC20 and reentrancy protections were inspected; Foundry passed. `DemoUSDC.sol:80–90` explicitly permits public test token minting. | Keep demo token confined to testnet. Independent contract audit, verified deployment bytecode/configuration, fix review and real-wallet integration tests are mandatory before any real-value consideration. |
| P0 | **Transaction recovery and finality.** `merchant_service.py:207–230` persists receipt, idempotency and confirmation in separate operations. Indexer `app/workers/indexer.py:59–85` delays by confirmations and halts on divergence; retained receipts/jobs are not automatically compensated. | Exercise crash/restart, ambiguous broadcast, reorg and concurrent shared-signer scenarios on isolated PostgreSQL and Base Sepolia; demonstrate safe reconciliation and finality policy. Keep signing disabled until acceptance. |
| P0 | **License and distribution rights.** No repository-wide LICENSE was present in the audited tree. | Maintainer and contributor rights review, explicit license decision and documented terms before describing the project as freely reusable open source or distributing public releases. |
| P1 | **Receipt provenance.** `backend/app/services/receipts/receipt_service.py:40–60` accepts user-provided display metadata, and a hash is optional. A configured-contract success check is not proof the caller, amount, action or reference ID matches that receipt. | Distinguish user notes/display receipts from server-verified event-derived payment evidence. Match canonical contract event, wallet and amount/reference before claiming verified receipt provenance; preserve smart-wallet/bundler flows. |
| P1 | **Stale index and availability.** Atomic batches and scoped manual rebuild exist, but readiness is database-only. `backend/app/workers/indexer.py` and `backend/OPERATIONS.md` document fail-closed indexing and manual correction. | Alert on cursor lag and checkpoint divergence; review stale projections, simulate a reorg and verify recovery on testnet before relying on indexed state. |
| P1 | **Historical logs and secrets.** The current Git tree contains historical audit logs, including `artifacts/splitvault-audit/logs/anvil.log`, with a development private-key section. These are not evidence of a live production credential. Root ignore rules don't untrack old files. | Review all tracked artifacts and complete a redacted full-history scanner run; remove raw key-bearing logs from the current tree after reviewing provenance; rotate any affected credentials. A cleanup commit does not erase prior history. Never reuse development keys. No actual values are included in this report. |
| P1 | **Main branch not protected.** GitHub branch metadata returned `protected: false` with no required contexts at review time. | Maintainer enables PR-only changes and required checks on main; verify protections against a harmless test PR. Configure appropriate review rules for the team; do not lock a solo maintainer out. |
| P1 | **Production traffic and infrastructure.** `backend/app/core/api_guard.py` admission controls are per process; `backend/docker-compose.yml` restricts local exposure but does not configure an external TLS gateway, distributed limits, real monitoring or backup retention. | Verify trusted proxy configuration, HTTPS, rate limits/abuse controls, restore drills, log retention, and alerting with an actual isolated staging deployment. |
| P1 | **Release candidate and live testnet acceptance.** Manual workflow exists but export has not run for the audited main source. Real Privy/RPC integration test was skipped in backend CI. | Run the candidate workflow and verify manifest, archive and loaded image IDs; exercise separate disposable testnet wallets, real login, group refunds/settlement, undo/finalize and mandate create/charge/revoke end-to-end. |

## Security and operational acceptance checklist

- [ ] Resolve frontend audit advisory; rerun and review full dependency audits.
- [ ] Review tracked logs and history using a trusted scanner such as Gitleaks with redaction; rotate any actual exposed credentials, without printing or copying them.
- [ ] Turn on main branch rules requiring the five existing CI jobs: backend
  pytest/pip-audit, Docker/PostgreSQL smoke, frontend build/browser tests,
  contract build/test/format and Dependency Review.
- [ ] Verify live Privy wallet unlink behavior, signer isolation, dedicated
  testnet-only wallet and server-side secret boundaries.
- [ ] Run release candidate export from reviewed main; verify artifact identity,
  checksum, package versions, Alembic revision and fresh PostgreSQL restore.
- [ ] Demonstrate real testnet flows with disposable wallets and no valuable
  assets. Record exact deployment addresses, bytecode/source and start blocks.
- [ ] Test signer restart/reconciliation, indexer divergence and database
  failover/backup restore; establish explicit finality and receipt provenance.
- [ ] Set gateway traffic controls, health/cursor/job alerts, backup and log
  retention, rollback/incident ownership.
- [ ] Approve repository licensing and publication/redistribution rights.
- [ ] Obtain independent smart-contract and application security review
  before any consideration of a real-value deployment.

## Historical provisional maturity score (Phase 17 baseline)

This is a qualitative engineering score of the audited source, not a measured
security guarantee or adoption forecast. The points reflect observed evidence
and limitations; the proposed changes are not counted as merged.

| Criterion | Score | Rationale |
| --- | ---: | --- |
| Code quality | 12/15 | Typed APIs, modular repositories/services and error handling; receipt provenance and operational edge cases remain. |
| Architecture/scalability | 8/10 | Separate API/indexer and transactional indexing; manual recovery, distributed admission and real concurrency still outstanding. |
| Security | 7/15 | Auth/merchant checks, secret redaction, tests and audits; known dependency advisory, historical artifacts and no independent audit. |
| Performance | 6/10 | SQL read improvements and benchmark; representative PostgreSQL and network capacity not verified. |
| Testing/reliability | 9/10 | Backend/contract/browser suites and PostgreSQL smoke pass; live integration skipped and finality/recovery incomplete. |
| Documentation | 8/10 | README, API reference, security and operations guides; verified live demo/deployment still missing. |
| DevOps/readiness | 8/10 | Pinned Actions, Dependabot, CI and candidate workflow; protection, run execution, hosted operations incomplete. |
| Developer experience | 4/5 | Local demo, Compose, migration and regression instructions; real configuration still requires setup. |
| Open-source readiness | 2/5 | Governance files, templates and private disclosure; no project-wide license. |
| Innovation/usefulness | 4/5 | Combined group escrow, reversible transfers and recurring limits in one testnet experience. |
| Discoverability/growth | 3/5 | Clear README and project purpose; repository metadata showed 1 star, 0 forks, no topics/homepage and no GitHub Release at review time. No adoption promise. |
| **Total** | **71/100** | **Strong testnet engineering progress; not production-ready.** |

## Historical Phase 17 scope and limitations

Reviewed current source paths for the authentication, merchant, receipt,
indexing, deployment, API controls and Solidity payment lifecycle; relevant
repository metadata, dependency lock entries and recent CI job logs; reran
the proposed Python changes locally. No live credentials, payments, account
changes, registry publication or external deployment were used. No new
Solidity, browser, Docker, or full-history secret scan was executed locally;
prior CI evidence is clearly identified above. No full dependency reachability
analysis, penetration test, independent contract audit, production load test
or external regulatory assessment was performed. Do not infer that all
source paths, historical files, deployed services or vulnerabilities have
been exhaustively reviewed.
