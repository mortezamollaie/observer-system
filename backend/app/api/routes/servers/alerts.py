"""Per-server alert webhook settings."""


from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db
from app.api.routes.servers.common import get_accessible_server
from app.core.crypto import encrypt_credential
from app.db.models.monitoring import ServerAlertConfig
from app.db.models.users import User
from app.schemas.server_operations import AlertSettingsPayload

router = APIRouter(prefix="/api/v1/servers", tags=["server tools"])


def _serialize_alert_config(config: ServerAlertConfig | None) -> dict:
    if not config:
        return {
            "failure_threshold": 3, "notify_recovery": True, "channel_name": "Operations",
            "webhook_configured": False, "quiet_start": "", "quiet_end": "", "timezone": "UTC",
            "cpu_threshold": None, "memory_threshold": None, "disk_threshold": None,
            "network_rx_threshold_bytes": None, "network_tx_threshold_bytes": None,
            "consecutive_metric_samples": 2,
        }
    return {
        "failure_threshold": config.failure_threshold,
        "notify_recovery": config.notify_recovery,
        "channel_name": config.channel_name,
        "webhook_configured": bool(config.webhook_url_encrypted),
        "quiet_start": config.quiet_start,
        "quiet_end": config.quiet_end,
        "timezone": config.timezone,
        "cpu_threshold": config.cpu_threshold,
        "memory_threshold": config.memory_threshold,
        "disk_threshold": config.disk_threshold,
        "network_rx_threshold_bytes": config.network_rx_threshold_bytes,
        "network_tx_threshold_bytes": config.network_tx_threshold_bytes,
        "consecutive_metric_samples": config.consecutive_metric_samples,
    }


@router.get("/{server_id}/alerts")
def get_alert_settings(
    server_id: int,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    get_accessible_server(database, user, server_id)
    config = database.scalar(select(ServerAlertConfig).where(ServerAlertConfig.server_id == server_id))
    return _serialize_alert_config(config)


@router.put("/{server_id}/alerts")
def put_alert_settings(
    server_id: int,
    payload: AlertSettingsPayload,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    get_accessible_server(database, user, server_id, "maintainer")
    config = database.scalar(select(ServerAlertConfig).where(ServerAlertConfig.server_id == server_id))
    if not config:
        config = ServerAlertConfig(server_id=server_id)
        database.add(config)
    values = payload.model_dump(exclude={"webhook_url", "clear_webhook"})
    for key, value in values.items():
        setattr(config, key, value)
    if payload.clear_webhook:
        config.webhook_url_encrypted = ""
    elif payload.webhook_url:
        config.webhook_url_encrypted = encrypt_credential(payload.webhook_url)
    database.commit()
    return _serialize_alert_config(config)
