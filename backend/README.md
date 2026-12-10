# SplitVault Backend

Production-oriented FastAPI backend, Alembic/SQLAlchemy persistence layer, and Base Sepolia (`chainId: 84532`) event indexer for **SplitVault**.

## Local Development

```bash
cd backend
cp .env.example .env
python -m pip install -e ".[dev]"

# Run Alembic migrations (PostgreSQL or configured DATABASE_URL)
alembic upgrade head

# Start API server
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload

# Start Base Sepolia event indexer worker (separate terminal)
python -m app.workers.indexer
```

## Running Tests

```bash
cd backend
python -m pytest -v

# Optional live Base Sepolia RPC smoke test:
BASE_SEPOLIA_INTEGRATION=1 python -m pytest tests/test_base_sepolia_integration.py -v
```

## Docker Compose

```bash
cd backend
cp .env.example .env
docker compose up --build
```

See [DEPLOYMENT.md](./DEPLOYMENT.md), [API_REFERENCE.md](./API_REFERENCE.md), [SECURITY.md](./SECURITY.md), and [OPERATIONS.md](./OPERATIONS.md).
