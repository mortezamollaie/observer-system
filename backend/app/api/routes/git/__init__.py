"""GitHub App integration: installation, repositories, pull requests and webhook.

Modules are included in this order; keep static paths ahead of parameter paths
that could match them.
"""

from fastapi import APIRouter

from app.api.routes.git import installation, pull_requests, repositories, webhook

router = APIRouter()
router.include_router(installation.router)
router.include_router(repositories.router)
router.include_router(pull_requests.router)
router.include_router(webhook.router)
