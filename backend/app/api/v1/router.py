"""Versioned API v1 router."""

from fastapi import APIRouter

from app.api.v1.endpoints import auth, health, merchant, receipts, vault

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(vault.router)
api_router.include_router(receipts.router)
api_router.include_router(merchant.router)
