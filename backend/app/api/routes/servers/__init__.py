"""Server management: registration, checks, reports, groups, alerts, probes, operations, installers and terminals.

Modules are included in this order; keep static paths ahead of parameter paths
that could match them.
"""

from fastapi import APIRouter

from app.api.routes.servers import (
    alerts,
    connection,
    container_logs,
    container_terminal,
    dashboard,
    groups,
    installer_steps,
    installer_tasks,
    maintenance,
    operations,
    probes,
    reports,
    servers,
    setup,
    terminal,
)

router = APIRouter()
router.include_router(servers.router)
router.include_router(setup.router)
router.include_router(dashboard.router)
router.include_router(reports.router)
router.include_router(connection.router)
router.include_router(groups.router)
router.include_router(alerts.router)
router.include_router(maintenance.router)
router.include_router(probes.router)
router.include_router(operations.router)
router.include_router(installer_steps.router)
router.include_router(installer_tasks.router)
router.include_router(terminal.router)
router.include_router(container_logs.router)
router.include_router(container_terminal.router)
