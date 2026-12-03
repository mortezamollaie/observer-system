"""Backup storage: S3 accounts, buckets, tracked projects, backup objects and container database backups.

Modules are included in this order; keep static paths ahead of parameter paths
that could match them.
"""

from fastapi import APIRouter

from app.api.routes.backups import buckets, container_backup_runs, container_backups, objects, projects, s3_accounts

router = APIRouter()
router.include_router(s3_accounts.router)
router.include_router(projects.router)
router.include_router(buckets.router)
router.include_router(objects.router)
router.include_router(container_backups.router)
router.include_router(container_backup_runs.router)
