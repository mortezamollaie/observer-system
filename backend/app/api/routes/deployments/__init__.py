"""Auto Deploy rules and the webhooks that trigger them.

Modules are included in this order; keep static paths ahead of parameter paths
that could match them.
"""

from fastapi import APIRouter

from app.api.routes.deployments import rules, webhooks

router = APIRouter()
router.include_router(rules.router)
router.include_router(webhooks.router)
