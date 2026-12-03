"""Per-server SMS alert thresholds and recipient."""

import hashlib

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db
from app.core.crypto import encrypt_credential
from app.db.models.monitoring import ServerOutageNotificationState, ServerSmsAlertConfig, SmsProviderSettings
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.sms_alerts import ServerSmsAlertUpdate
from app.services.access.servers import require_server_access

router = APIRouter(prefix="/api/v1/servers", tags=["SMS alerts"])


def get_accessible_server(database: Session, user: User, server_id: int, role: str) -> MonitoredServer:
    server = database.get(MonitoredServer, server_id)
    if not server or server.is_archived:
        raise HTTPException(status_code=404, detail="Server not found")
    require_server_access(user, server, role, database)
    return server


def _serialize(config: ServerSmsAlertConfig | None, provider: SmsProviderSettings | None) -> dict:
    return {
        "enabled": bool(config and config.enabled),
        "cpu_threshold": config.cpu_threshold if config else None,
        "memory_threshold": config.memory_threshold if config else None,
        "disk_threshold": config.disk_threshold if config else None,
        "mobile_configured": bool(config and config.recipient_mobile_encrypted),
        "provider_configured": bool(provider and provider.api_key_encrypted and provider.template_id),
    }


@router.get("/{server_id}/sms-alerts")
def get_server_sms_alert(
    server_id: int,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    get_accessible_server(database, user, server_id, "viewer")
    config = database.scalar(select(ServerSmsAlertConfig).where(ServerSmsAlertConfig.server_id == server_id))
    return _serialize(config, database.get(SmsProviderSettings, 1))


@router.put("/{server_id}/sms-alerts")
def put_server_sms_alert(
    server_id: int,
    payload: ServerSmsAlertUpdate,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    get_accessible_server(database, user, server_id, "maintainer")
    if payload.clear_recipient and payload.mobile:
        raise HTTPException(status_code=422, detail="Choose a new mobile number or clear the stored number")
    if payload.enabled and all(
        threshold is None
        for threshold in (payload.cpu_threshold, payload.memory_threshold, payload.disk_threshold)
    ):
        raise HTTPException(status_code=422, detail="Set at least one resource threshold before enabling SMS alerts")

    config = database.scalar(select(ServerSmsAlertConfig).where(ServerSmsAlertConfig.server_id == server_id))
    provider = database.get(SmsProviderSettings, 1)
    existing_mobile = bool(config and config.recipient_mobile_encrypted)
    has_mobile_after_update = bool(payload.mobile) or (existing_mobile and not payload.clear_recipient)
    if payload.enabled:
        if not provider or not provider.api_key_encrypted or not provider.template_id:
            raise HTTPException(status_code=409, detail="Configure the SMS.ir API key and pattern ID in Settings first")
        if not has_mobile_after_update:
            raise HTTPException(status_code=422, detail="Enter a mobile number for this server before enabling SMS alerts")
    should_rearm = (
        config is None
        or not config.enabled
        or config.cpu_threshold != payload.cpu_threshold
        or config.memory_threshold != payload.memory_threshold
        or config.disk_threshold != payload.disk_threshold
        or payload.clear_recipient
        or bool(payload.mobile and config.recipient_mobile_hash != hashlib.sha256(payload.mobile.encode("utf-8")).hexdigest())
    )
    if config is None:
        config = ServerSmsAlertConfig(server_id=server_id)
        database.add(config)
    config.enabled = payload.enabled
    config.cpu_threshold = payload.cpu_threshold
    config.memory_threshold = payload.memory_threshold
    config.disk_threshold = payload.disk_threshold
    if payload.clear_recipient:
        config.recipient_mobile_encrypted = ""
        config.recipient_mobile_hash = ""
    elif payload.mobile:
        config.recipient_mobile_encrypted = encrypt_credential(payload.mobile)
        config.recipient_mobile_hash = hashlib.sha256(payload.mobile.encode("utf-8")).hexdigest()
    if should_rearm:
        states = database.scalars(
            select(ServerOutageNotificationState).where(
                ServerOutageNotificationState.server_id == server_id,
                ServerOutageNotificationState.alert_key.in_(
                    ("sms:metric:cpu", "sms:metric:memory", "sms:metric:disk")
                ),
            )
        ).all()
        for state in states:
            state.active = False
            state.consecutive_count = 0
    database.commit()
    database.refresh(config)
    return _serialize(config, provider)
