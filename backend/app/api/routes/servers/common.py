"""Helpers shared by the server routes: access-checked lookup and response serialization."""

import logging
from datetime import timedelta, timezone

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.core.clock import utc_now
from app.core.config import get_settings
from app.db.models.monitoring import MonitoringSettings
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.servers import ServerResponse
from app.services.access.servers import require_server_access

logger = logging.getLogger(__name__)


def global_check_interval(database: Session) -> int:
    settings_row = database.get(MonitoringSettings, 1)
    return settings_row.server_check_interval_minutes if settings_row else get_settings().server_check_interval_minutes


def serialize_server(server: MonitoredServer) -> ServerResponse:
    is_stale = server_is_stale(server)
    return ServerResponse(
        id=server.id,
        name=server.name,
        address=server.address,
        description=server.description,
        environment=server.environment,
        owner=server.owner,
        tags=server.tags or [],
        ssh_username=server.ssh_username,
        ssh_port=server.ssh_port,
        ssh_key_configured=bool(server.ssh_private_key_encrypted or (server.server_group and server.server_group.ssh_private_key_encrypted)),
        ssh_check_interval_minutes=server.ssh_check_interval_minutes,
        last_ssh_checked_at=server.last_ssh_checked_at,
        last_ssh_status=server.last_ssh_status,
        last_ssh_error=server.last_ssh_error,
        last_ssh_latency_ms=server.last_ssh_latency_ms,
        docker_access_status=server.docker_access_status,
        ssh_sudo_available=server.ssh_sudo_available,
        docker_access_checked_at=server.docker_access_checked_at,
        is_active=server.is_active,
        is_archived=server.is_archived,
        is_stale=is_stale,
        group_id=server.group_id,
        group_name=server.server_group.name if server.server_group else '',
        created_at=server.created_at,
    )


def server_is_stale(server: MonitoredServer) -> bool:
    checked_at = server.last_ssh_checked_at
    if checked_at and checked_at.tzinfo is None:
        checked_at = checked_at.replace(tzinfo=timezone.utc)
    return bool(
        checked_at
        and utc_now() - checked_at >= timedelta(minutes=server.ssh_check_interval_minutes * 2)
    )


def clean_tags(tags: list[str]) -> list[str]:
    cleaned = []
    seen = set()
    for tag in tags:
        value = tag.strip()
        if not value or len(value) > 40:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Tags must contain 1 to 40 characters")
        normalized = value.casefold()
        if normalized not in seen:
            cleaned.append(value)
            seen.add(normalized)
    if len(cleaned) > 20:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="A server can have at most 20 tags")
    return cleaned


def get_accessible_server(database: Session, user: User, server_id: int, role: str = "viewer") -> MonitoredServer:
    server = database.get(MonitoredServer, server_id)
    if not server or server.is_archived:
        raise HTTPException(status_code=404, detail="Server not found")
    require_server_access(user, server, role, database)
    return server
