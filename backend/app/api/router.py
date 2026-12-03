"""Registry of every API router, grouped by domain.

FastAPI matches routes in registration order. Routers here use distinct path
prefixes, so their order only matters when two share a prefix; within a package
the package's own __init__ fixes the order.
"""

from fastapi import APIRouter

from app.api.routes import (
    auth,
    backups,
    commands,
    containers,
    deployments,
    git,
    integrations,
    monitoring,
    project_pools,
    references,
    servers,
    system,
    telegram,
    users,
)

api_router = APIRouter()
for domain in (
    auth,
    users,
    servers,
    containers,
    monitoring,
    telegram,
    commands,
    deployments,
    git,
    project_pools,
    references,
    backups,
    integrations,
    system,
):
    api_router.include_router(domain.router)
