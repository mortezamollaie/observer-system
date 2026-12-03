"""Monitoring settings, SMS alerts and logs, and uptime checks.

Modules are included in this order; keep static paths ahead of parameter paths
that could match them.
"""

from fastapi import APIRouter

from app.api.routes.monitoring import settings, sms_alerts, sms_logs, uptime

router = APIRouter()
router.include_router(settings.router)
router.include_router(sms_alerts.router)
router.include_router(sms_logs.router)
router.include_router(uptime.router)
