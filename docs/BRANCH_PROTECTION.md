# Proposed main branch protection

**Status:** configuration proposal; not applied. The maintainer has requested
PR-only merges and all five existing CI jobs as required checks. Changes to
repository settings need separate approval.

## Exact proposed ruleset

Go to [Settings → Rules → Rulesets](https://github.com/akagyani/SplitVault/settings/rules)
as an authorized maintainer. Inspect existing rules, overlapping branch
protection, repository access and any bypasses before creating or updating a
rule. If classic protection is used instead, configure equivalent requirements
on [Settings → Branches](https://github.com/akagyani/SplitVault/settings/branches).
Do not stack conflicting protections.

| Setting | Proposed configuration |
| --- | --- |
| Ruleset name | Protect main |
| Target | Exact branch `main` only |
| Enforcement | Active, only after separate approval |
| Require pull request before merging | Enabled |
| Required approvals | 0 while there is no independent available reviewer; raise to 1 after a second authorized reviewer is confirmed |
| Require conversation resolution | Enabled |
| Require status checks | Enabled; all five jobs below |
| Require branch to be up to date before merging | Enabled |
| Expected check source | GitHub Actions, where the UI offers it |
| Restrict deletions | Enabled |
| Block force pushes | Enabled |
| Bypass | None by default; review explicitly before any exception |
| Require linear history, signed commits, merge queue or deployments | Not part of this proposal; preserve the existing merge workflow |

All five exact job names were observed in the successful Phase 19 pull
request. Select the actual check context displayed by GitHub (the UI can
prefix a job name with its workflow name):

1. `Pytest Suite & pip-audit (Ubuntu / Python 3.12)`
2. `Docker Compose / PostgreSQL smoke test`
3. `Build, test, and format contracts`
4. `Frontend lint, typecheck, and build`
5. `Dependency review (high and critical)`

The strict Release Preflight is **not** a required ordinary pull request
check. It is a separately dispatched release assessment and will continue
to fail while existing high-severity npm findings remain unresolved. A
passing report-only development audit is not a clean security audit.

## Acceptance and rollback

- [ ] Record existing protection settings without exposing account secrets.
- [ ] Confirm an admin can maintain and edit the ruleset, and every exact
  check can be selected from recent workflow runs.
- [ ] Approve the rules and apply them through the repository UI or authorized API.
- [ ] Open a harmless PR from a fresh branch, wait for all five checks, and
  verify that missing/failed required checks block merging. Confirm a normal
  PR can be merged if all required conditions are met. Do not attempt a
  destructive push or create a production change to test the rule.
- [ ] Record the ruleset URL and status, and verify it targets only main.

If a misconfiguration prevents intended PR merges, use authorized settings
access to correct the exact context or review requirement; do not disable
security controls permanently or enable force-push as a workaround.
Do not record credentials or account recovery material in the repository.

See [GitHub's ruleset documentation](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)
and the [release gate](RELEASE_GATE.md).
