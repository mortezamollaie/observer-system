"""Maintenance windows that pause alerts for a server."""

from datetime import timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db
from app.api.routes.servers.common import get_accessible_server
from app.core.clock import utc_now
from app.db.models.servers import ServerMaintenanceWindow
from app.db.models.users import User
from app.schemas.server_operations import MaintenancePayload

router = APIRouter(prefix="/api/v1/servers", tags=["server tools"])


@router.get("/{server_id}/maintenance")
def list_maintenance_windows(
    server_id: int,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> list[dict]:
    get_accessible_server(database, user, server_id)
    windows = database.scalars(
        select(ServerMaintenanceWindow)
        .where(ServerMaintenanceWindow.server_id == server_id)
        .order_by(ServerMaintenanceWindow.starts_at.desc())
        .limit(100)
    ).all()
    return [{"id": w.id, "starts_at": w.starts_at, "ends_at": w.ends_at, "description": w.description} for w in windows]


@router.post("/{server_id}/maintenance", status_code=201)
def create_maintenance_window(
    server_id: int,
    payload: MaintenancePayload,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    get_accessible_server(database, user, server_id, "maintainer")
    if payload.starts_at.tzinfo is None or payload.ends_at.tzinfo is None:
        raise HTTPException(status_code=422, detail="Maintenance timestamps must include a timezone")
    starts_at = payload.starts_at.astimezone(timezone.utc)
    ends_at = payload.ends_at.astimezone(timezone.utc)
    now = utc_now()
    if starts_at < now - timedelta(minutes=1) or ends_at <= starts_at or ends_at - starts_at > timedelta(days=30):
        raise HTTPException(status_code=422, detail="Choose a future window up to 30 days long")
    window = ServerMaintenanceWindow(
        server_id=server_id, starts_at=starts_at, ends_at=ends_at,
        description=payload.description.strip(), created_by_user_id=user.id,
    )
    database.add(window)
    database.commit()
    database.refresh(window)
    return {"id": window.id, "starts_at": window.starts_at, "ends_at": window.ends_at, "description": window.description}


@router.delete("/{server_id}/maintenance/{window_id}", status_code=204)
def delete_maintenance_window(
    server_id: int,
    window_id: int,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> None:
    get_accessible_server(database, user, server_id, "maintainer")
    window = database.get(ServerMaintenanceWindow, window_id)
    if not window or window.server_id != server_id:
        raise HTTPException(status_code=404, detail="Maintenance window not found")
    database.delete(window)
    database.commit()
