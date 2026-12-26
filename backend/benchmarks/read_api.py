"""Run a repeatable, isolated, in-process read API load test (no external I/O)."""

import argparse
import asyncio
from collections import Counter
from contextvars import ContextVar
from dataclasses import dataclass
from importlib.metadata import version
import json
import math
from pathlib import Path
import platform
from tempfile import TemporaryDirectory
from time import perf_counter

import httpx
from sqlalchemy import URL, event, insert
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.dependencies import get_auth_service
from app.core.config import Settings, get_settings
from app.core.exceptions import UnauthorizedError
from app.core.logging import configure_logging
from app.db.base import Base
from app.db.session import get_db_session
from app.main import create_app
from app.models import Mandate, Pool, PoolContribution, Transfer, TxReceipt
from app.repositories.identity_repo import IdentityRepository
from app.services.auth.privy_service import AuthenticatedIdentity

WALLET = "0x" + "1" * 40
OTHER = "0x" + "2" * 40
CONTRACT = "0x" + "3" * 40
HASH = "0x" + "a" * 64
TOKEN = "synthetic-benchmark-token"
IDENTITY = AuthenticatedIdentity("did:privy:benchmark", None, ((WALLET, "external"),))
ROUTES = {
    "/api/v1/livez": None,
    "/api/v1/readyz": None,
    "/api/v1/pools": "pools",
    "/api/v1/transfers": "transfers",
    "/api/v1/mandates": "mandates",
    "/api/v1/receipts": "receipts",
}
BATCH = 500
sql_count: ContextVar[Counter | None] = ContextVar("benchmark_sql_count", default=None)


class SyntheticAuth:
    """Only substituted on the isolated benchmark app; no production route."""

    async def authenticate(self, token: str) -> AuthenticatedIdentity:
        if token != TOKEN:
            raise UnauthorizedError("Invalid synthetic benchmark token.")
        return IDENTITY


@dataclass(frozen=True)
class Sample:
    status: int
    elapsed_ms: float
    valid: bool
    selects: int
    statements: int


def percentile(values: list[float], fraction: float) -> float | None:
    """Nearest-rank percentile; preserve empty samples as unavailable."""
    if not values:
        return None
    ordered = sorted(values)
    return round(ordered[max(0, math.ceil(len(ordered) * fraction) - 1)], 3)


async def seed(factory, rows: int) -> None:
    """Insert deterministic synthetic payments, with half belonging to one wallet."""
    async with factory() as session:
        await IdentityRepository(session).upsert_user_with_wallets(
            IDENTITY.privy_did, None, list(IDENTITY.wallets)
        )
        for start in range(1, rows + 1, BATCH):
            pools, contribs, transfers, mandates, receipts = [], [], [], [], []
            for i in range(start, min(start + BATCH, rows + 1)):
                owner = WALLET if i % 2 == 0 else OTHER
                common = {"id": i, "chain_id": 84532, "contract_address": CONTRACT}
                pools.append(dict(common, creator_address=owner, vendor_address=OTHER,
                                  title=f"Synthetic pool {i}", target_amount=1000,
                                  total_deposited=25, deadline_unix=2_000_000_000,
                                  expected_participants=2, participant_count=1,
                                  created_tx_hash=HASH, created_block=i))
                contribs.append(dict(pool_id=i, chain_id=84532, contract_address=CONTRACT,
                                     contributor_address=owner, amount=25, last_tx_hash=HASH))
                transfers.append(dict(common, sender_address=owner, recipient_address=CONTRACT,
                                      amount=25, created_at_unix=i, unlock_time_unix=i + 60,
                                      initiated_tx_hash=HASH, created_block=i))
                mandates.append(dict(common, payer_address=owner, payee_address=CONTRACT,
                                     label=f"Synthetic mandate {i}", max_amount_per_period=1000,
                                     period_seconds=60, created_tx_hash=HASH, created_block=i))
                receipts.append(dict(wallet_address=owner, kind="pool", ref_id=str(i),
                                     event="created", title=f"Synthetic receipt {i}", summary="Synthetic",
                                     status_label="Done", tone="success", at_unix=i, tx_hash=HASH))
            for model, records in ((Pool, pools), (PoolContribution, contribs),
                                   (Transfer, transfers), (Mandate, mandates), (TxReceipt, receipts)):
                await session.execute(insert(model), records)
        await session.commit()


def valid_payload(path: str, payload: dict, rows: int, limit: int) -> bool:
    """Check content, wallet isolation, sort order and paging, not just 200s."""
    key = ROUTES[path]
    if key is None:
        return payload == {"ok": True}
    records = payload.get(key)
    expected = range(rows, 0, -1) if key == "pools" else range(rows - rows % 2, 0, -2)
    expected = expected[:limit]
    if not isinstance(records, list) or len(records) != len(expected):
        return False
    if key == "receipts":
        return [entry.get("refId") for entry in records] == [str(i) for i in expected]
    if [entry.get("id") for entry in records] != [str(i) for i in expected]:
        return False
    if payload.get("nextCursor") != (str(expected[-1]) if len(expected) == limit else None):
        return False
    return key != "pools" or all(
        entry.get("myContribution") == ("25" if i % 2 == 0 else "0")
        for entry, i in zip(records, expected)
    )


async def request_one(client, path: str, rows: int, limit: int) -> Sample:
    counter = Counter()
    token = sql_count.set(counter)
    start = perf_counter()
    status, valid = 0, False
    try:
        async with asyncio.timeout(15):
            response = await client.get(path, params={"limit": limit} if ROUTES[path] else None)
            elapsed = (perf_counter() - start) * 1000
            status = response.status_code
            if status == 200:
                try:
                    valid = valid_payload(path, response.json(), rows, limit)
                except (AttributeError, TypeError, ValueError):
                    valid = False
    except (TimeoutError, httpx.HTTPError):
        elapsed = (perf_counter() - start) * 1000
    finally:
        sql_count.reset(token)
    return Sample(status, elapsed, valid, counter["select"], counter["all"])


def summarize(samples: list[Sample]) -> dict:
    valid = [sample for sample in samples if sample.valid]
    values = [sample.elapsed_ms for sample in valid]
    return {
        "requests": len(samples),
        "successful": len(valid),
        "failed": len(samples) - len(valid),
        "status_counts": dict(sorted(Counter(str(sample.status) for sample in samples).items())),
        "p50_ms": percentile(values, .50),
        "p95_ms": percentile(values, .95),
        "p99_ms": percentile(values, .99),
        "max_selects_per_request": max((sample.selects for sample in valid), default=None),
        "max_sql_statements_per_request": max((sample.statements for sample in valid), default=None),
    }


async def run_scenario(client, concurrency: int, requests: int, rows: int, limit: int) -> dict:
    """Closed-loop bounded workers; queue wait before dispatch is excluded."""
    # Warm each route before timing; abort rather than benchmark a broken fixture.
    warmup = [await request_one(client, path, rows, limit) for path in ROUTES]
    if not all(sample.valid for sample in warmup):
        raise RuntimeError("Benchmark warmup failed. Check synthetic data and API.")
    paths = tuple(ROUTES)
    tasks = iter(paths[i % len(paths)] for i in range(requests))
    by_route: dict[str, list[Sample]] = {path: [] for path in paths}

    async def worker():
        for path in tasks:
            sample = await request_one(client, path, rows, limit)
            by_route[path].append(sample)

    start = perf_counter()
    await asyncio.gather(*(worker() for _ in range(concurrency)))
    duration = perf_counter() - start
    all_samples = [sample for samples in by_route.values() for sample in samples]
    summary = summarize(all_samples)
    return {
        "concurrency": concurrency,
        "duration_seconds": round(duration, 4),
        "successful_requests_per_second": round(summary["successful"] / duration, 2),
        **summary,
        "routes": {path: summarize(samples) for path, samples in by_route.items()},
    }


async def benchmark(rows: int, requests: int, levels: list[int], limit: int) -> dict:
    if not 2 <= rows <= 20_000 or not 6 <= requests <= 10_000 or not 1 <= limit <= 100:
        raise ValueError("Rows must be 2–20000, requests 6–10000, limit 1–100.")
    if not levels or len(set(levels)) != len(levels) or not all(1 <= n <= min(64, requests) for n in levels):
        raise ValueError("Use distinct concurrency levels from 1–64, not exceeding requests.")
    if len(levels) * (requests + len(ROUTES)) > 90_000:
        raise ValueError("Benchmark exceeds the bounded local admission budget.")
    # No configurable DB or target URL. Only a new temp DB is written.
    with TemporaryDirectory(prefix="splitvault-read-bench-") as tmp:
        url = URL.create("sqlite+aiosqlite", database=str(Path(tmp) / "benchmark.sqlite3"))
        engine = create_async_engine(url, pool_size=5, max_overflow=10, pool_pre_ping=True)
        factory = async_sessionmaker(engine, expire_on_commit=False)

        def before_cursor_execute(_conn, _cursor, statement, _params, _context, _many):
            counter = sql_count.get()
            if counter is not None:
                counter["all"] += 1
                if statement.lstrip().upper().startswith("SELECT"):
                    counter["select"] += 1

        event.listen(engine.sync_engine, "before_cursor_execute", before_cursor_execute)
        try:
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)
            await seed(factory, rows)

            # model_construct avoids inheriting .env or external settings here.
            settings = Settings.model_construct(
                environment="local", database_url=url.render_as_string(hide_password=False),
                enable_embedded_indexer=False, api_rate_peer_per_minute=100_000,
                api_rate_global_per_minute=1_000_000,
            )
            app = create_app(settings)
            auth = SyntheticAuth()

            async def session_override():
                async with factory() as session:
                    yield session

            app.dependency_overrides[get_db_session] = session_override
            app.dependency_overrides[get_settings] = lambda: settings
            app.dependency_overrides[get_auth_service] = lambda: auth
            # No lifespan worker, Uvicorn listener, RPC, or real auth.
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app, raise_app_exceptions=False),
                base_url="http://benchmark.invalid",
                headers={"Authorization": f"Bearer {TOKEN}"},
                trust_env=False,
            ) as client:
                scenarios = []
                for level in levels:
                    scenarios.append(await run_scenario(client, level, requests, rows, limit))
        finally:
            await engine.dispose()
    return {
        "schema_version": 1,
        "mode": "in-process ASGI / temporary SQLite / synthetic auth",
        "python": platform.python_version(),
        "platform": platform.platform(),
        "dependencies": {name: version(name) for name in ("fastapi", "sqlalchemy", "httpx", "aiosqlite")},
        "rows_per_table": rows,
        "limit": limit,
        "requests_per_level": requests,
        "scenarios": scenarios,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rows", type=int, default=2000)
    parser.add_argument("--requests", type=int, default=300)
    parser.add_argument("--concurrency", type=int, nargs="+", default=[1, 8, 16])
    parser.add_argument("--limit", type=int, default=50)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--max-p95-ms", type=float, help="Optional machine-specific per-route p95 budget.")
    args = parser.parse_args()
    if args.max_p95_ms is not None and (not math.isfinite(args.max_p95_ms) or args.max_p95_ms <= 0):
        parser.error("--max-p95-ms must be a finite positive number.")
    configure_logging("ERROR")
    try:
        result = asyncio.run(benchmark(args.rows, args.requests, args.concurrency, args.limit))
    except (ValueError, RuntimeError) as exc:
        parser.exit(1, f"Benchmark failed: {exc}\n")
    output = json.dumps(result, indent=2) + "\n"
    if args.output:
        # Refuse to overwrite an existing file.
        with args.output.open("x", encoding="utf-8") as handle:
            handle.write(output)
    print(output, end="")
    failed = any(s["failed"] for s in result["scenarios"])
    slow = args.max_p95_ms is not None and any(
        r["p95_ms"] is not None and r["p95_ms"] > args.max_p95_ms
        for s in result["scenarios"] for r in s["routes"].values()
    )
    return int(failed or slow)


if __name__ == "__main__":
    raise SystemExit(main())
