# SplitVault Backend — Deployment Guide

## 0. Credential-free demo preview (recommended first)

Before generating or publishing a candidate, review the [maintainer release gate](docs/RELEASE_GATE.md), including rights review and strict audits. A passing preflight alone is not release approval.

Use the [dedicated simulation preview guide](docs/DEMO_DEPLOYMENT.md) for a separate, access-restricted frontend with live merchant actions disabled. It requires no backend, database, RPC or Privy credentials. The sections below describe actual testnet infrastructure for a reviewed, separately approved trial; do not use them to launch the simulation.

## 1. Prerequisites
- Supabase PostgreSQL 15+ (`DATABASE_URL` pooler `:6543` + `DATABASE_DIRECT_URL` session pooler `:5432`)
- Base Sepolia RPC URL (`CHAIN_ID=84532`)
- Deployed contract addresses (`DEMO_USDC_ADDRESS`, `GROUP_POOL_ADDRESS`, `REVERSIBLE_TRANSFER_ADDRESS`, `RECURRING_ALLOWANCE_ADDRESS`)
- Privy App ID & App Secret (`PRIVY_APP_ID`, `PRIVY_APP_SECRET`)

---

## 2. Single-instance testnet development (Vercel + Render + Supabase)

### A. Render Free Tier (Python Web Service — 2 Commands Only)
1. Create a **Web Service** on Render pointing to this repo with **Root Directory** = `backend` and **Runtime** = `Python 3`.
2. Set the two Render commands:
   - **Build Command:** `pip install .`
   - **Start Command:** `alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port $PORT`
   - This combined migration/start command is a single-instance **testnet convenience**,
     not a concurrent or production rollout strategy. For managed deployments,
     run a backed-up migration once in a separate release step and start the API
     with Uvicorn only after success; do not migrate on every replica startup.
3. Add environment variables from `backend/.env.example` and set:
   - `ENABLE_EMBEDDED_INDEXER=true` (runs the Base Sepolia event indexer inside the web service so no paid Background Worker is required)
   - `CORS_ORIGINS=https://<your-vercel-app>.vercel.app`

### B. Vercel Free Tier (Next.js Frontend — 2 Commands Only)
1. Import the repo in Vercel with **Root Directory** = `SplitVault/frontend` and **Framework Preset** = `Next.js`.
2. Set the two Vercel commands (or leave defaults):
   - **Install Command:** `npm ci`
   - **Build Command:** `npm run build`
3. Add environment variables from `SplitVault/frontend/.env.example`, setting `FASTAPI_INTERNAL_URL=https://<your-render-service>.onrender.com` and the matching `INTERNAL_SERVICE_KEY`.

---

## 3. Local Container Development (Docker Compose)

Follow [the Docker Compose guide](backend/README.md#option-3--docker-compose-local-postgresql)
to configure `backend/.env.docker`, build the images and start the local stack.
Compose uses its bundled PostgreSQL database, waits for a successful Alembic
migration, and binds the API to loopback. The database is isolated from external
networks; API and indexer are on an additional egress-capable network so they
can reach the RPC (and the API can reach Privy). The indexer receives no signer
or authentication secrets.

For managed cloud deployment, build the API and indexer images separately with
`backend/` as the build context. Configure the intended managed database URLs
in the hosting platform, run migrations once as a separate step, and use
`/api/v1/readyz` as the API readiness probe and `/api/v1/livez` for liveness.
Keep `ENABLE_EMBEDDED_INDEXER=false` when using a separate indexer; run only one
active indexer. The Compose stack is a local/testnet development configuration,
not a hardened public deployment. See [operations](backend/OPERATIONS.md) for
reservation reconciliation and database migration precautions.


## 4. Versioned backend release candidates

The manual [Backend Release Candidate](https://github.com/akagyani/SplitVault/actions/workflows/release-candidate.yml)
workflow builds the API and indexer from an exact `main` commit, labels the
images with the source SHA and candidate version, smoke-tests the migration,
readiness, non-root runtime, and isolated worker against temporary PostgreSQL,
then exports the **tested** image pair with a SHA-256 manifest. The uploaded
workflow artifact is retained for 14 days and is accessible to people with
read access to the repository; do not treat it as private storage. It does not create a Git tag,
GitHub Release, registry package, public service, or deployment transaction.

Before dispatching, review the exact source commit, backend/frontend/contract
CI results and dependency advisories (frontend audit is report-only). Verify
redistribution permissions for any artifact you intend to share. A successful
candidate build is not release sign-off, a security audit, or evidence of live
testnet integration. The workflow is restricted to `main`; only explicit
manual runs produce candidate artifacts. Use a unique version such as
`v0.1.0-rc.1` per candidate. The archive contains Linux backend images, not a
configured frontend or deployed contracts. The Python/Node release versions
are not automatically changed by labeling these images.

### Verify and load a candidate (Windows PowerShell)

Download the artifact from the successful workflow run for the intended
commit. Extract it into `backend/candidate/`; retain its source commit and
version from the workflow page. Use the verifier from a trusted checkout
of that commit. From the backend directory (activated Python environment):

```powershell
# Replace the placeholder with the complete 40-character SHA from the run.
$expectedSource = "REPLACE_WITH_VERIFIED_COMMIT_SHA"
$version = "v0.1.0-rc.1"

python -m release_tools.bundle verify --directory candidate --expected-version $version --expected-source $expectedSource
if ($LASTEXITCODE -ne 0) { throw "Candidate verification failed" }

docker load --input candidate/splitvault-backend-images.tar.gz
if ($LASTEXITCODE -ne 0) { throw "Docker load failed" }

python -m release_tools.bundle verify --directory candidate --expected-version $version --expected-source $expectedSource --check-images
if ($LASTEXITCODE -ne 0) { throw "Loaded candidate differs from manifest" }

$manifest = Get-Content candidate/release-manifest.json -Raw | ConvertFrom-Json
$env:SPLITVAULT_RELEASE = $manifest.version
$env:SPLITVAULT_POSTGRES_IMAGE = $manifest.postgres_image
docker pull $env:SPLITVAULT_POSTGRES_IMAGE
if ($LASTEXITCODE -ne 0) { throw "Cannot pull tested PostgreSQL digest" }
```

The verifier checks the archive hash and byte length before loading, and checks
local Docker image IDs, platform, version and source labels after loading.
The manifest is not a signature: obtain both files from the trusted workflow
run and compare the source SHA independently. Do not load an untrusted
archive merely because a checksum matches. Images and PostgreSQL must support
the host's container platform. Floating Python base images and Python package
ranges still mean rebuilding the same commit may not produce identical
bytes; deploy verified saved images rather than rebuilding them.

### Start an isolated candidate stack

Use a new Compose project and a fresh dedicated environment file rather than
reusing a running database or signer. Copy `docker.env.example` to
`.env.candidate`, set a new random URL-safe password privately and use an unused
API port (for example 8001). Leave contract addresses and signing/auth secrets
empty for the readiness-only smoke. Ensure `ENVIRONMENT=local` and the intended
testnet chain ID. Do not print the resolved Compose configuration containing
passwords.

```powershell
docker compose -p splitvault-candidate --env-file .env.candidate -f docker-compose.yml -f docker-compose.release.yml config --quiet
docker compose -p splitvault-candidate --env-file .env.candidate -f docker-compose.yml -f docker-compose.release.yml up --no-build -d api
docker compose -p splitvault-candidate --env-file .env.candidate -f docker-compose.yml -f docker-compose.release.yml ps --all
Invoke-RestMethod http://localhost:8001/api/v1/livez
Invoke-RestMethod http://localhost:8001/api/v1/readyz
```

The release overlay uses the selected versioned API image for both API and
migration, its matching indexer image, and the tested database digest.
It deliberately retains the base Compose build definitions for local
development; always pass `--no-build` for a candidate. The API remains bound
to loopback. Verify migration exit code 0, the running image IDs, expected
Alembic revision and health probes. Start at most one indexer only after
configuring and independently verifying the Base Sepolia addresses/start block.
Keep signing disabled until an operator has verified the complete testnet flow.
For hosted staging, configure managed database, TLS, network/rate controls
and secrets separately; this Compose override is not production infrastructure.

### Upgrade, rollback and retention

- Before replacing a staging version, record both versions' manifest, exact
  image IDs, migration head, frontend commit and configured contract addresses.
  Stop the API, signer and indexer before incompatible database migrations.
  Back up the database and verify restore on a disposable copy; reconcile
  unresolved signing jobs first.
- Keep the previous verified image bundle available in secure storage before
  updating; workflow artifacts expire. Never delete a database volume to
  roll back an application. Do not reuse one candidate version for multiple
  source commits even though Docker tags themselves are mutable.
- Roll back the app image pair together only if the installed DB schema is
  compatible with the older application. Otherwise keep payment services
  stopped and plan a reviewed migration/restore. Restoring a database backup
  does not undo onchain payments and may lose newer writes. Reconcile the
  canonical chain and payment jobs before restoring signing.
- After any change, repeat readiness, migration and image checks, inspect
  cursor lag, error rates and unresolved jobs, and then manually approve
  testnet traffic. Never use this workflow's successful status to claim
  mainnet readiness.

The release workflow does not automatically push to GHCR, publish a GitHub
Release, roll back the database, deploy contracts or send tokens. Once license,
independent security review and testnet validation are resolved, separately
approve public distribution and a versioned release with reviewed changelog.
