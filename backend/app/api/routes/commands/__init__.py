"""Saved command projects, their steps, runs, tags and folders.

Modules are included in this order; keep static paths ahead of parameter paths
that could match them.
"""

from fastapi import APIRouter

from app.api.routes.commands import folders, projects, runs, steps, tags

router = APIRouter()
router.include_router(projects.router)
router.include_router(steps.router)
router.include_router(runs.router)
router.include_router(tags.router)
router.include_router(folders.router)
