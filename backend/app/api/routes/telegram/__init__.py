"""Telegram bots, chats, notification routing and delivery history.

Modules are included in this order; keep static paths ahead of parameter paths
that could match them.
"""

from fastapi import APIRouter

from app.api.routes.telegram import bots, chats, deliveries, routing

router = APIRouter()
router.include_router(bots.router)
router.include_router(chats.router)
router.include_router(routing.router)
router.include_router(deliveries.router)
