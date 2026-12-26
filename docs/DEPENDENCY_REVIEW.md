# Wallet SDK dependency advisory — Phase 21 recheck

**Date:** 26 December 2026. **Source:** unchanged frontend lockfile in merged
main `88672712ee4b89a4fd30b8fd454553cbed29d121` (Phase 20, PR #36).

## Finding

[GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)
is high severity and its affected range is Zod versions before 4.6.6.
The advisory is tracked in [issue #20](https://github.com/akagyani/SplitVault/issues/20).

The unchanged `SplitVault/frontend/package-lock.json` resolves this path:

```text
@privy-io/react-auth@3.53.1
  @walletconnect/ethereum-provider@2.26.0
    @reown/appkit@1.8.19
      @reown/appkit-wallet@1.8.19
        zod@3.22.4
```

The 26 December npm registry queries returned:

| Package queried | Latest version returned | Relevant declared dependency |
| --- | --- | --- |
| @privy-io/react-auth | 3.54.0 | @walletconnect/ethereum-provider 2.26.0 |
| @walletconnect/ethereum-provider | 2.26.2 | @reown/appkit 1.8.19 |
| @reown/appkit-wallet | 2.0.0 | zod 3.22.4 |

These are observed registry results, not a promise that the versions remain
latest. The obvious upgrades do not demonstrate a compatible patched chain.
A full alternative-SDK migration, dependency reachability assessment, or
proof of exploitability in SplitVault was not performed. The release remains
blocked; no suppression, forced major override or breaking downgrade is
proposed.

## Reproduce the investigation

From `SplitVault/frontend` in a clean checkout:

```powershell
npm view @privy-io/react-auth@latest version dependencies.@walletconnect/ethereum-provider --registry=https://registry.npmjs.org
npm view @walletconnect/ethereum-provider@latest version dependencies.@reown/appkit --registry=https://registry.npmjs.org
npm view @reown/appkit-wallet@latest version dependencies.zod --registry=https://registry.npmjs.org
npm ls zod
npm audit --audit-level=high --registry=https://registry.npmjs.org
```

The first three commands inspect public package metadata; the last two
inspect the actual installed dependency tree and advisories. Use the project's
supported Node version and a clean locked install for acceptance evidence.
Do not run `npm audit fix --force` reflexively.

## Closure criteria

- [ ] Identify an upstream compatible SDK/dependency release that resolves
  all copies of vulnerable Zod.
- [ ] Review peer and dependency constraints, lockfile delta and security
  advisories. Ensure npm audit no longer reports this advisory.
- [ ] Run full strict Release Preflight, production build, lint, typecheck,
  browser regression tests and actual disposable-account Privy login,
  wallet connect/sign, merchant authorization and payment lifecycle tests.
- [ ] Record results against the exact candidate SHA, then close issue #20
  and reevaluate the public-release gate.

Both the Phase 19 and [Phase 20 frontend audits](https://github.com/akagyani/SplitVault/actions/runs/51966457901) reported ten high-severity entries through the
dependency chain; this review does not treat those as independently verified
application exploit paths. Development CI may remain green because the
existing npm audit step is report-only. Release preflight must fail on
high-severity findings or audit errors.

## Other pending security work

The merged Phase 20 change removes the named historical raw Anvil log from main; it does not remove Git history. A full Git history scan
was not run in Phase 21 because the repository clone attempt failed TLS
certificate verification. Do not disable TLS verification to work around
that failure. Use an authorized full clone with trusted certificates and
follow the redacted history-scan procedure in [the release gate](RELEASE_GATE.md).
