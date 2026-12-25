# SplitVault Backend — Deployment Guide

## 1. Prerequisites
- Supabase PostgreSQL 15+ (`DATABASE_URL` pooler `:6543` + `DATABASE_DIRECT_URL` session pooler `:5432`)
- Base Sepolia RPC URL (`CHAIN_ID=84532`)
- Deployed contract addresses (`DEMO_USDC_ADDRESS`, `GROUP_POOL_ADDRESS`, `REVERSIBLE_TRANSFER_ADDRESS`, `RECURRING_ALLOWANCE_ADDRESS`)
- Privy App ID & App Secret (`PRIVY_APP_ID`, `PRIVY_APP_SECRET`)

---

## 2. Free-Tier 2-Command Deployment (Vercel + Render + Supabase)

### A. Render Free Tier (Python Web Service — 2 Commands Only)
1. Create a **Web Service** on Render pointing to this repo with **Root Directory** = `backend` and **Runtime** = `Python 3`.
2. Set the two Render commands:
   - **Build Command:** `pip install .`
   - **Start Command:** `alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port $PORT`
3. Add environment variables from `backend/.env.example` and set:
   - `ENABLE_EMBEDDED_INDEXER=true` (runs the Base Sepolia event indexer inside the web service so no paid Background Worker is required)
   - `CORS_ORIGINS=https://<your-vercel-app>.vercel.app`

### B. Vercel Free Tier (Next.js Frontend — 2 Commands Only)
1. Import the repo in Vercel with **Root Directory** = `SplitVault/frontend` and **Framework Preset** = `Next.js`.
2. Set the two Vercel commands (or leave defaults):
   - **Install Command:** `npm install`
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
