# Maintainer release gate and launch checklist

**Baseline:** [main at 88672712ee4b89a4fd30b8fd454553cbed29d121](https://github.com/akagyani/SplitVault/commit/88672712ee4b89a4fd30b8fd454553cbed29d121), inspected 26 December 2026 after the Phase 20 merge. Phase 21 adds MIT licensing and proposed protection rules; this is not a release authorization.

## Decision by distribution scope

| Scope | Decision at baseline | Evidence required to proceed |
| --- | --- | --- |
| Credential-free local simulation | Verified for the reviewed build | Use the verified walkthrough; no live credentials or funds. |
| Private, access-restricted hosted simulation | Not deployed; conditional | Approve rights/hosting access; resolve applicable dependency findings; deploy dedicated build and verify actual origin. |
| Public simulation / redistributable release | Blocked | Confirm distribution rights and license; strict audits; reviewed artifacts/history; protected main; actual hosted verification if advertised. |
| Invitation-only Base Sepolia trial | Blocked | All prior applicable checks plus reviewed contracts/configuration, disposable wallets, full live integration, recovery/finality, monitoring and rollback. |
| Mainnet or real-value service | Out of scope | Independent smart-contract and application reviews, resolved findings, production infrastructure and applicable legal/compliance assessment. |

No release, tag, registry push, public deployment or live transaction is performed by this phase.

## 1. Maintainer licensing decision

At the Phase 20 baseline, audited main lacked a repository-level `LICENSE`, `LICENSE.md`, `LICENSE.txt` and `COPYING`; individual Solidity sources such as `DemoUSDC.sol` carry MIT SPDX identifiers. File-level declarations do not authorize relicensing all project files, artwork or third-party contributions. Public visibility alone is not a general reuse license.

**Phase 21 decision:** the maintainer confirmed that the relevant rights holders approve MIT licensing for project-owned software and associated documentation. The root [LICENSE](../LICENSE) uses the standard MIT text, with the collective notice “SplitVault contributors.” This does not transfer ownership, replace third-party terms or authorize unrelated assets. Consult [GitHub's license guidance](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository) and [MIT terms](https://choosealicense.com/licenses/mit/).

- [ ] Identify code, artwork, documentation and third-party components and their respective rights holders.
- [ ] Confirm the original project/fork terms and contributor permissions; preserve third-party notices and file-specific obligations.
- [x] Maintainer confirmed relevant rights-holder consent to MIT.
- [x] Add the official MIT text as root `LICENSE` with collective copyright notice.
- [ ] Review final notices/asset permissions and verify the license is on merged main.
- [x] Update README and CONTRIBUTING to describe MIT reuse/contribution terms.

A blank or placeholder license, a fabricated copyright claim or a license added without rights review is not acceptance. The automated check only detects the file; it cannot establish rights.

## 2. Repository and security controls

See the [proposed exact ruleset and separate-approval steps](BRANCH_PROTECTION.md). Open [Settings → Rules](https://github.com/akagyani/SplitVault/settings/rules) (or [Branches](https://github.com/akagyani/SplitVault/settings/branches) for classic rules) as a maintainer. Configure **main** for PR-only changes, required checks and resolved conversations. Disable force pushes and branch deletion. Choose required review count based on available independent reviewers; do not lock a solo maintainer out. Confirm that the checks are sourced from GitHub Actions and test the rule on a harmless PR before enabling any stricter rule. See [protected branch guidance](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).

Exact job names observed on [Phase 19 PR #35](https://github.com/akagyani/SplitVault/pull/35):

| Workflow | Job name |
| --- | --- |
| Backend Tests & Dependency Audit (Linux CI) | Pytest Suite & pip-audit (Ubuntu / Python 3.12) |
| Backend Tests & Dependency Audit (Linux CI) | Docker Compose / PostgreSQL smoke test |
| Smart Contract CI | Build, test, and format contracts |
| Frontend CI | Frontend lint, typecheck, and build |
| Dependency Review | Dependency review (high and critical) |

Use the exact contexts exposed by the rules UI (display may include workflow/job names). All five jobs run on PRs targeting main. The proposed backend CI also runs the metadata checker unit tests; it does not require currently blocked distribution metadata during PRs. Do not require the manual release preflight for ordinary development merges: it is deliberately expected to fail until current distribution blockers are resolved.

- [ ] Verify current rules and save evidence of enforcement; Phase 17 observed unprotected main, but the Phase 20 settings page did not load.
- [ ] Review [security settings](https://github.com/akagyani/SplitVault/settings/security_analysis): dependency graph, Dependabot, private vulnerability reporting and secret scanning/push protection where eligible.
- [ ] Review the [Phase 21 upstream dependency recheck](DEPENDENCY_REVIEW.md). Confirm [issue #20](https://github.com/akagyani/SplitVault/issues/20) is closed only after a compatible upstream wallet dependency fix passes strict npm audit and real login/connect/sign regression tests.
- [ ] Review all current tracked artifacts and all reachable Git history using a trusted redacting scanner; never output unredacted findings or upload them to public CI. For example, with a reviewed Gitleaks installation, use `gitleaks git --redact=100 --log-opts="--all" .` from a full clone (confirm flags for installed version). Rotate actual exposed credentials, investigate scope, and coordinate any necessary history cleanup with contributors; deletion of a current file does not remove prior copies.
- [ ] Confirm the legacy raw Anvil log is absent from the release tree, and that known development keys are never used for valuable assets. Verify the remainder of the artifact directory separately.

The Phase 20 merge removed the previously identified raw development log from the current tree, not rewriting history. Its absence was verified on the merged main SHA. Do not treat absence as evidence that secrets were never exposed.

## 3. Manual technical preflight

The merged **Release Preflight (no publication)** workflow runs on explicit manual dispatch, using the selected source SHA. Review the workflow before dispatching. It tests the metadata checker, verifies a nonempty tracked root LICENSE and absence of the named raw log, and independently runs a strict Node 22 high/critical npm audit and Python 3.12 pip-audit. Registry errors fail the audit instead of counting as clean. There are no write permissions, signers, public uploads, deployments or release creation. The npm audit uses the existing lock and skips lifecycle scripts; the Python job resolves dependencies afresh because the backend currently uses bounded, not fully locked, package versions.

After the relevant review and merge, use [Actions](https://github.com/akagyani/SplitVault/actions) → Release Preflight (no publication) → Run workflow on **main**. Record the exact run SHA and all job URLs. Expect a failing metadata job until the approved LICENSE is present on main and a failing frontend audit until the advisory is resolved; **do not weaken the gate or set continue-on-error**.

Equivalent local checks from an isolated clean checkout:

```powershell
python -m unittest discover -s scripts/tests -p 'test_release_metadata.py' -v
python scripts/check_release_metadata.py
cd SplitVault/frontend
npm ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org
npm audit --audit-level=high --registry=https://registry.npmjs.org
```

Run Python audit in a separate disposable backend virtual environment with the project's supported Python version: `python -m pip install -e ".[dev]" pip-audit`, then `python -m pip_audit`. Audit output must be reviewed even below the high threshold; pass status is not an exhaustive vulnerability assessment.

## 4. Release candidate acceptance (no public release yet)

- [ ] Confirm current main SHA, applicable PR checks and strict audit results; a partial push workflow is not a substitute for all PR jobs.
- [ ] After rights/distribution review, manually dispatch the [Backend Release Candidate](https://github.com/akagyani/SplitVault/actions/workflows/release-candidate.yml) workflow on reviewed main using a unique proposed version such as `v0.1.0-rc.1`.
- [ ] Verify manifest, archive SHA-256, source commit and image IDs; verify migrations and backup/restore as described in [DEPLOYMENT.md](../DEPLOYMENT.md#4-versioned-backend-release-candidates). Record exact Python resolved dependencies and PostgreSQL digest.
- [ ] Rebuild and verify dedicated simulation with [the demo deployment guide](DEMO_DEPLOYMENT.md), review screenshots and mobile notifications. Do not advertise an unverified URL.
- [ ] If approving live Base Sepolia trial, record reviewed chain ID, contract addresses, source and deployed bytecode, all integration/recovery results and actual readiness alerts; use only disposable testnet accounts.
- [ ] Approve reviewed release notes ([draft](RELEASE_NOTES_DRAFT.md)), version, commit, assets, limitations, and audience.
- [ ] When all applicable gates are closed, explicitly approve tag and prerelease publication. Do not promote a draft or prerelease to stable solely because CI passed.

## 5. Evidence record (complete privately before publication)

For each gate, record: candidate version and SHA; date; accountable maintainer/reviewer; status (pass, fail or unverified); reproducible test and artifact URL/digest; known limitations; decision. Do not include credentials or personal wallet data. Recheck evidence if SHA, dependencies, infrastructure, configuration or artifact bytes change. The final go/no-go is a maintainer decision, not a CI output.

## 6. Launch only after the applicable gates

Apply About description, topics and the reviewed social image after verifying project identity and permission; set homepage only to a verified URL. Use the [community growth and launch playbook](COMMUNITY_GROWTH.md) for the announcement campaign. Publish a simulation or testnet release as what it is, not as an audited or proven production payments platform. For the current evidence and blockers, see [PRODUCTION_READINESS.md](../PRODUCTION_READINESS.md).
