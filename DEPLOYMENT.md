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

## 3. Dedicated Container Deployment (Docker / Paid Workers)
When running the indexer as a separate container, leave `ENABLE_EMBEDDED_INDEXER=false`:
```bash
cd backend
docker build -f Dockerfile -t splitvault-api:latest .
docker build -f Dockerfile.indexer -t splitvault-indexer:latest .
docker compose up -d
```
- `db` and `indexer` run exclusively on the isolated `internal` Docker network.
- `api` bridges `public` and `internal` networks on `API_PORT` (default `8000`).
- `indexer` does **not** receive `DEMO_MERCHANT_PRIVATE_KEY`, `KEEPER_PRIVATE_KEY`, `PRIVY_APP_SECRET`, or `INTERNAL_SERVICE_KEY`.
