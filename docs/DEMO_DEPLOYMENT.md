# Dedicated simulation preview and testnet acceptance

A dedicated frontend build is the smallest deployable preview of SplitVault.
No wallet login, testnet RPC, real payment, backend, database or merchant secret
is needed for it. It is not a release of the live signing/payment service.
Do not deploy until maintainer approval of applicable rights and security requirements. Use a private, access-restricted preview until licensing, dependency review and the [readiness gates](../PRODUCTION_READINESS.md) are resolved; follow the [maintainer release gate](RELEASE_GATE.md). Do not use
production credentials or real funds.

## 1. Build locally with an explicit safety lock

Start from the reviewed branch in a clean checkout. Use Node 22 and npm. Do not
copy live environment files into this checkout. Dedicated preview builds
require these variable names to be absent/blank:

- `NEXT_PUBLIC_PRIVY_APP_ID`, `NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL`
- `NEXT_PUBLIC_DEMO_USDC_ADDRESS`, `NEXT_PUBLIC_GROUP_POOL_ADDRESS`,
  `NEXT_PUBLIC_REVERSIBLE_TRANSFER_ADDRESS`, `NEXT_PUBLIC_RECURRING_ALLOWANCE_ADDRESS`
- `NEXT_PUBLIC_DEMO_MERCHANT_ADDRESS`, `FASTAPI_INTERNAL_URL`, `INTERNAL_SERVICE_KEY`
- `DEMO_MERCHANT_PRIVATE_KEY` (legacy; never belongs in the frontend)

The build checks variable **names** and refuses live configuration without
logging values. Setting `NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY=1` fixes the mode in
the production build: the UI mounts the simulation and the Next.js merchant
adapter rejects POST with HTTP 403 and error code `demo-only` before reading
credentials/body or calling the backend. Do not use this flag as a generic
server security boundary; do not configure any live dependencies in the
preview and do not deploy a separately accessible live backend for it. The
wallet SDK remains a repository dependency and the existing advisory is not
resolved by this mode.

From the repository root, in PowerShell:

```powershell
cd SplitVault\frontend
$env:NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY = "1"
npm ci
npm run build
npm run start -- --hostname 127.0.0.1 --port 3000
```

On Bash, from the repository root:

```bash
cd SplitVault/frontend
npm ci
NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY=1 npm run build
NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY=1 npm run start -- --hostname 127.0.0.1 --port 3000
```

Stop if the build reports conflicting variable names. Remove them from the
preview environment and ignored local env files rather than printing or
copying secrets. Run only one Next server/build in this directory. A normal
live testnet build needs a separate environment and build; don't reuse the
preview's build artifact.

In a second terminal under `SplitVault/frontend`, run:

```bash
node scripts/verify-demo.mjs http://127.0.0.1:3000
```

The verifier performs a GET of the entry page and a POST of an empty JSON
object to the merchant route **without authorization or credentials**. It
requires the simulation entry and explicit 403 `demo-only` response; a
normal auth error or an unavailable backend does not count. Redirects, timeouts
or other responses fail. Use it only against your own isolated preview.

## 2. Prepare a separate hosted preview

Use a separate managed Next.js project (for example Vercel) with access
restricted while the project is under review. Do not change the live testnet
project. Vercel's [build settings](https://vercel.com/docs/builds/configure-a-build)
and [Node versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions)
describe the configuration. Select the actual supported values in the host's UI.

| Setting | Value |
| --- | --- |
| Source | Reviewed SplitVault commit; no automatic release publication |
| Root directory | `SplitVault/frontend` |
| Framework | Next.js (server deployment; not a static export) |
| Node major | 22 |
| Install | `npm ci` |
| Build | `npm run build` |
| Preview build environment | `NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY=1` |
| Live configuration | None; do not import the env file from a live project |
| Backend/database | Not needed |
| Default access | Reviewers only; check hosting access settings before creating deployment |

Set the flag for **every** intended environment in this separate project,
including the first deployment. Do not connect a deployment to main if doing
so automatically publishes a public URL before review. A provider account,
permissions, spending limits, deployment protection and terms are maintainer
decisions. No hosting account or credentials are needed for local verification;
this document does not assert that a provider deployment has occurred.

Record the resulting HTTPS origin, deployment ID, source commit, build date,
environment name and visibility in the maintainer notes. If building from a
GitHub branch, verify the deployment source SHA against that branch. If the
host allows access tests without login, use the verifier with that HTTPS
origin; if protected, log in through the host's authorized browser flow and
manually verify the equivalent checks. Never pass an access token to the script
or paste a private preview URL with credentials into documentation.

## 3. Verify browser experience before sharing

See the [local verification record and reviewed screenshots](DEMO_VERIFICATION.md) for example evidence. Complete this checklist again against the actual preview being shared.

- [ ] Page loads, explicitly shows `Local demo`, and never offers live wallet sign-in.
- [ ] No Privy, external RPC or merchant requests are needed to enter or use the simulation.
- [ ] The merchant POST is denied with 403 and `demo-only`, even before authentication.
- [ ] Complete the [local demo walkthrough](DEMO_WALKTHROUGH.md) on desktop and phone width.
- [ ] Check the off-chain receipt marker and disabled onchain verification.
- [ ] Review console/network errors, keyboard navigation, screen sizes and host access settings.
- [ ] Record source SHA, browser version, date and actual verification results.
- [ ] Review all screenshots for sensitive data; don't present simulations as onchain evidence.
- [ ] Review licensing and the [remaining release gates](../PRODUCTION_READINESS.md) before linking publicly.

To capture **local** screenshots from the isolated production browser test
server, in PowerShell from `SplitVault/frontend`:

```powershell
npx playwright install chromium
$env:SPLITVAULT_CAPTURE_DEMO = "1"
npm run test:e2e
Remove-Item Env:SPLITVAULT_CAPTURE_DEMO
```

On Bash: `SPLITVAULT_CAPTURE_DEMO=1 npm run test:e2e`. The capture test uses
fictional demo inputs and stores three PNGs under `test-results/`. Manual
Frontend CI dispatch also captures them from the source revision of the run
and uploads an artifact retained for seven days. This is not a deployment or
an automatic publication of screenshots; inspect images before distributing.
Do not run the suite with a dev server using the same build directory.

## 4. Separate live Base Sepolia trial (blocked until readiness review)

Do not enable merchant signing just to make a demo work. Host the simulation
without a backend. For the actual isolated trial, after the readiness gates
and maintainer approval:

1. Verify Base Sepolia chain ID 84532 and reviewed versions of the four deployed
   contracts. Record addresses, deployment transactions, source SHA, and
   verified bytecode. Do not infer deployed addresses from examples.
2. Use separate disposable testnet accounts, dedicated RPC and Privy
   configuration. Never place a key or secret in a public variable.
3. Run and verify the [backend release candidate](../DEPLOYMENT.md#4-versioned-backend-release-candidates)
   in a dedicated Compose project; use the API's `/api/v1/livez` and
   `/api/v1/readyz`, record migration revision, and verify signer isolation.
4. Verify login, unlinked-wallet denial, group settlement/refunds, undo window
   and finalization, mandate limits/revoke, failed/ambiguous payment recovery
   and receipt provenance. Record testnet transaction hashes and actual
   outcomes without exposing accounts' private data.
5. Monitor indexer lag, reconciliation, failures, gateway limits and health.
   Keep actual signing disabled until successful recovery and finality tests.
6. Resolve any failures before a public testnet launch. No mainnet/real-value
   use; an independent contract audit is required before considering it.

Do not fill out the acceptance checklist without evidence. A successful
simulation build or CI run does not establish testnet integration or
production safety.
