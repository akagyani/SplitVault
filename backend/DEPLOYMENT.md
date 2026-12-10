# SplitVault Backend — Deployment Guide

## 1. Prerequisites
- Supabase PostgreSQL 15+ (`DATABASE_URL` pooler + `DATABASE_DIRECT_URL` port 5432 with `ssl=require`)
- Base Sepolia RPC URL (`CHAIN_ID=84532`)
- Deployed contract addresses (`DEMO_USDC_ADDRESS`, `GROUP_POOL_ADDRESS`, `REVERSIBLE_TRANSFER_ADDRESS`, `RECURRING_ALLOWANCE_ADDRESS`)
- Privy App ID & App Secret (`PRIVY_APP_ID`, `PRIVY_APP_SECRET`)

## 2. Database Migrations
Always run Alembic migrations against the direct PostgreSQL connection (`DATABASE_DIRECT_URL`):
```bash
cd backend
alembic upgrade head
```
The initial migration (`0001_initial_schema`) creates all 13 tables and enables PostgreSQL Row Level Security (`RLS`) on each table.

## 3. Docker Build & Startup
```bash
cd backend
docker build -f Dockerfile -t splitvault-api:latest .
docker build -f Dockerfile.indexer -t splitvault-indexer:latest .
docker compose up -d
```
- `db` and `indexer` run exclusively on the isolated `internal` Docker network.
- `api` bridges `public` and `internal` networks on `API_PORT` (default `8000`).
- `indexer` does **not** receive `DEMO_MERCHANT_PRIVATE_KEY`, `KEEPER_PRIVATE_KEY`, `PRIVY_APP_SECRET`, or `INTERNAL_SERVICE_KEY`.

## 4. Next.js Thin Adapter Wiring (Frozen Frontend)
To route `POST /api/demo-merchant/charge` through FastAPI without modifying any client-side code, set in `SplitVault/frontend/.env.local`:
```env
FASTAPI_INTERNAL_URL=https://api.yourdomain.com
INTERNAL_SERVICE_KEY=<matching-secret>
```
