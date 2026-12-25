# SplitVault — Deployment & Infrastructure Architecture

**Backend:** Containerized Python 3.12+ (FastAPI + Worker processes)  
**Database:** Supabase PostgreSQL (managed)  
**Frontend:** Existing Next.js 15 deployment (Vercel / Node) — **unchanged**  
**Network:** Base Sepolia (`chainId: 84532`)

---

## 1. Container & Process Topology

```mermaid
flowchart LR
    subgraph LocalOrProd["Docker / Cloud Runtime"]
        API["splitvault-api (uvicorn app.main:app)"]
        Indexer["splitvault-indexer (python -m app.workers.indexer)"]
    end

    subgraph External["Managed Services"]
        Next["Existing Next.js Frontend"]
        Supabase[("Supabase PostgreSQL")]
        RPC["Base Sepolia RPC"]
        Privy["Privy Auth API / JWKS"]
    end

    Next -- "HTTPS (Thin Adapter + Direct Reads)" --> API
    API --> Supabase
    API --> Privy
    API --> RPC
    Indexer --> RPC
    Indexer --> Supabase
```

- **Why Separate Processes?**
  - `splitvault-api` scales horizontally behind a load balancer without duplicating `eth_getLogs` polling or keeper transactions.
  - `splitvault-indexer` runs as a single active replica (`replicas: 1`) to guarantee sequential cursor updates per contract.
  - A dedicated keeper and automated recovery worker are proposed, not implemented.

---

## 2. Docker & Local Development (`backend/docker-compose.yml`)

- **Base Image:** `python:3.12-slim` (multi-stage build with `pip`, non-root `appuser`, API `HEALTHCHECK` hitting `GET /api/v1/readyz`).
- **Local Services in `docker-compose.yml`:**
  1. `db`: `postgres:16-alpine` (bundled PostgreSQL for local development; separate deployment configuration is required for Supabase).
  2. `migrate`: one-shot container running `alembic upgrade head` before `api` / `indexer` start.
  3. `api`: FastAPI on loopback port `8000` by default.
  4. `indexer`: Base Sepolia event indexer worker.

API and indexer have RPC egress; only the API publishes a host port. Use
`docker.env.example` as the template for `.env.docker`.

---

## 3. Environment Configuration

| Variable | Process | Purpose |
| :--- | :--- | :--- |
| `ENVIRONMENT` | All | `local` \| `staging` \| `production` |
| `DATABASE_URL` | All | `postgresql+asyncpg://...` (Supabase PgBouncer/direct + `ssl=require`) |
| `DATABASE_DIRECT_URL` | Alembic | Direct port `5432` URL for migrations |
| `BASE_SEPOLIA_RPC_URL` | All | Primary Base Sepolia HTTPS RPC |
| `BASE_SEPOLIA_RPC_FALLBACK_URL` | All | Secondary fallback RPC |
| `CHAIN_ID` | All | `84532` (asserted at startup) |
| `DEMO_USDC_ADDRESS` | All | Deployed `DemoUSDC` address |
| `GROUP_POOL_ADDRESS` | All | Deployed `GroupPoolEscrow` address |
| `REVERSIBLE_TRANSFER_ADDRESS` | All | Deployed `ReversibleTransfer` address |
| `RECURRING_ALLOWANCE_ADDRESS` | All | Deployed `RecurringAllowance` address |
| `PRIVY_APP_ID` | API | Privy App ID (`aud` claim) |
| `PRIVY_APP_SECRET` | API | Privy server API secret (wallet verification) |
| `DEMO_MERCHANT_PRIVATE_KEY` | API / Keeper | Throwaway merchant signer key (Base Sepolia ETH for gas) |
| `KEEPER_PRIVATE_KEY` | Keeper | Dedicated permissionless `finalizeTransfer` signer key |
| `INTERNAL_SERVICE_KEY` | API / Next.js | Shared secret for the Next.js `/api/demo-merchant/charge` thin adapter |
| `CORS_ORIGINS` | API | Allowed frontend origin(s) |

---

## 4. Production Deployment Checklist

1. **Supabase Setup:** Create project, obtain `DATABASE_URL` (pooler) and `DATABASE_DIRECT_URL`, run `alembic upgrade head` (verify database access controls separately).
2. **ABI Packaging:** Verify the backend's checked-in `backend/app/abis/` files match the deployed contracts; both Dockerfiles copy that directory with the application.
3. **Container Hosting (Fly.io / Railway / Render / ECS):**
   - Deploy `splitvault-api` behind TLS with `GET /api/v1/readyz` readiness probe.
   - Deploy `splitvault-indexer` as a single-instance background worker (no public ports).
4. **Frontend Wiring (Zero Client Changes):**
   - Set `FASTAPI_INTERNAL_URL` and `INTERNAL_SERVICE_KEY` in the Next.js server environment if routing `/api/demo-merchant/charge` through the thin adapter.
   - Keep `NEXT_PUBLIC_*` variables untouched so `Web3Provider` and `DemoEngine` continue operating identically.
