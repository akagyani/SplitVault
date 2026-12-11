"""Async SQLAlchemy engine and session management."""

from collections.abc import AsyncIterator
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings


def prepare_asyncpg_url_and_args(raw_url: str) -> tuple[str, dict[str, Any]]:
    """Normalize asyncpg connection URL and extract Supabase/PgBouncer connect_args."""
    url = raw_url
    connect_args: dict[str, Any] = {}
    if url.startswith("postgresql+asyncpg://"):
        parts = urlsplit(url)
        query_items = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if k.lower() != "sslmode"]
        if any(k.lower() == "sslmode" for k, _ in parse_qsl(parts.query)):
            connect_args["ssl"] = "require"
        url = urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query_items), parts.fragment))
        if "supabase" in url:
            connect_args["ssl"] = "require"
        if "pooler.supabase" in url or ":6543" in url:
            # PgBouncer transaction pooling does not support asyncpg prepared statement caching
            connect_args["statement_cache_size"] = 0
    return url, connect_args


def build_engine(database_url: str | None = None) -> AsyncEngine:
    """Create an async SQLAlchemy engine."""
    raw = database_url or get_settings().database_url
    url, connect_args = prepare_asyncpg_url_and_args(raw)
    return create_async_engine(url, pool_pre_ping=True, connect_args=connect_args)


_engine: AsyncEngine | None = None
_session_factory: async_sessionmaker[AsyncSession] | None = None


def get_engine() -> AsyncEngine:
    """Return singleton async engine."""
    global _engine
    if _engine is None:
        _engine = build_engine()
    return _engine


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    """Return singleton async session factory."""
    global _session_factory
    if _session_factory is None:
        _session_factory = async_sessionmaker(get_engine(), expire_on_commit=False, class_=AsyncSession)
    return _session_factory


async def dispose_engine() -> None:
    """Dispose the database engine on graceful shutdown."""
    global _engine, _session_factory
    if _engine is not None:
        await _engine.dispose()
        _engine = None
        _session_factory = None


async def get_db_session() -> AsyncIterator[AsyncSession]:
    """FastAPI dependency yielding an async database session."""
    factory = get_session_factory()
    async with factory() as session:
        yield session
