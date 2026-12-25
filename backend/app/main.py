"""FastAPI application entrypoint."""

import asyncio
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.v1.router import api_router
from app.core.api_guard import APIGuardMiddleware
from app.core.config import Settings, get_settings
from app.core.exceptions import AppError, RateLimitError
from app.core.logging import configure_logging, get_logger
from app.core.request_logging import RequestLoggingMiddleware
from app.db.session import dispose_engine
from app.workers.indexer import run_worker

logger = get_logger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    configure_logging(settings.log_level)
    logger.info(
        "api_starting",
        environment=settings.environment,
        chain_id=settings.chain_id,
        embedded_indexer=settings.enable_embedded_indexer,
    )
    indexer_task: asyncio.Task[None] | None = None
    if settings.enable_embedded_indexer:
        indexer_task = asyncio.create_task(run_worker(manage_engine=False))
    try:
        yield
    finally:
        if indexer_task is not None:
            indexer_task.cancel()
            with suppress(asyncio.CancelledError):
                await indexer_task
        await dispose_engine()
        logger.info("api_stopped")


def create_app(settings_override: Settings | None = None) -> FastAPI:
    settings = settings_override or get_settings()
    app = FastAPI(
        title="SplitVault Backend API",
        version="0.1.0",
        lifespan=lifespan,
    )

    # CORS stays outside the request middleware so sanitized error responses
    # also receive CORS headers. Preflight is handled directly by CORS.
    app.add_middleware(APIGuardMiddleware, settings=settings)
    app.add_middleware(RequestLoggingMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "X-Internal-Service-Key"],
        expose_headers=["X-Request-ID", "Retry-After"],
    )

    @app.exception_handler(AppError)
    async def handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        headers = {"Cache-Control": "no-store"}
        if isinstance(exc, RateLimitError):
            headers["Retry-After"] = str(exc.retry_after_seconds)
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": exc.message, "code": exc.code},
            headers=headers,
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
        first = exc.errors()[0] if exc.errors() else {}
        msg = str(first.get("msg", "That request wasn't understood."))
        return JSONResponse(
            status_code=400,
            content={"error": msg, "code": "bad-request"},
            headers={"Cache-Control": "no-store"},
        )

    @app.get("/", include_in_schema=False)
    async def root() -> dict[str, str]:
        """Return API discovery links at root so `/` does not return 404."""
        return {
            "service": "SplitVault Backend API",
            "docs": "/docs",
            "health": "/api/v1/health",
        }

    app.include_router(api_router)
    return app


app = create_app()
