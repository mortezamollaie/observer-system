"""System status: health, runtime information and the activity feed.

Modules are included in this order; keep static paths ahead of parameter paths
that could match them.
"""

from fastapi import APIRouter

from app.api.routes.system import activity_events, health, information

router = APIRouter()
router.include_router(activity_events.router)
router.include_router(information.router)
router.include_router(health.router)
