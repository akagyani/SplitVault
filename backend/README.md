# SplitVault Backend

Production-oriented FastAPI backend, Alembic/SQLAlchemy persistence layer, and Base Sepolia (`chainId: 84532`) event indexer for **SplitVault**.

## Local Development (Primary: Windows / Local SQLite, Optional: Linux / PostgreSQL)

### Option 1 (Primary) — Windows PowerShell

```powershell
cd backend
copy .env.example .env
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"

# Run Alembic migrations (defaults to local SQLite in .env.example)
.\.venv\Scripts\python.exe -m alembic upgrade head

# Start FastAPI server on http://localhost:8000
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### Option 2 (Optional) — Linux / WSL2 / Docker (Full PostgreSQL + On-Chain Signer + Indexer)

```bash
# Optional Linux / WSL2 local execution:
# cd backend
# cp .env.example .env
# # Uncomment the PostgreSQL DATABASE_URL lines in .env if using PostgreSQL
# python3 -m venv .venv-linux && source .venv-linux/bin/activate
# python -m pip install -e ".[dev]"
# alembic upgrade head
# uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
# python -m app.workers.indexer

# Optional Docker Compose (PostgreSQL + migrations + API + indexer):
# cd backend && cp .env.example .env && docker compose up --build
```

See [DEPLOYMENT.md](./DEPLOYMENT.md), [API_REFERENCE.md](./API_REFERENCE.md), [SECURITY.md](./SECURITY.md), and [OPERATIONS.md](./OPERATIONS.md).
