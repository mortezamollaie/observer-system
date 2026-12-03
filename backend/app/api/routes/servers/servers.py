"""Server list, detail, status updates and deletion."""

import ipaddress

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db, require_admin, require_feature_access
from app.api.routes.servers.common import clean_tags, serialize_server
from app.db.models.servers import MonitoredServer, ServerGroup
from app.db.models.users import User
from app.schemas.servers import ServerPageResponse, ServerResponse, ServerUpdate
from app.services.access.servers import require_server_access, visible_server_filter
from app.services.servers.containers import invalidate_server_container_snapshot

router = APIRouter(prefix="/api/v1/servers", tags=["servers"])


@router.get("", response_model=list[ServerResponse])
def list_servers(
    user: User = Depends(require_feature_access("commands")),
    database: Session = Depends(get_db),
    include_archived: bool = Query(default=False),
) -> list[ServerResponse]:
    query = select(MonitoredServer).order_by(MonitoredServer.created_at.desc())
    if not include_archived:
        query = query.where(MonitoredServer.is_archived.is_(False))
    query = query.where(MonitoredServer.is_setup_pending.is_(False))
    # Same group-membership rule as the detail and tool endpoints, so every listed server opens.
    access_filter = visible_server_filter(user, database)
    if access_filter is not None:
        query = query.where(access_filter)
    servers = database.scalars(query).all()
    return [serialize_server(server) for server in servers]


@router.get("/page", response_model=ServerPageResponse)
def list_servers_page(
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=8, ge=1, le=8),
    include_archived: bool = Query(default=False),
) -> ServerPageResponse:
    conditions = []
    access_filter = visible_server_filter(user, database)
    if access_filter is not None:
        conditions.append(access_filter)
    if not include_archived:
        conditions.append(MonitoredServer.is_archived.is_(False))
    conditions.append(MonitoredServer.is_setup_pending.is_(False))

    total = database.scalar(select(func.count(MonitoredServer.id)).where(*conditions)) or 0
    servers = database.scalars(
        select(MonitoredServer)
        .where(*conditions)
        .order_by(MonitoredServer.created_at.desc(), MonitoredServer.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return ServerPageResponse(
        items=[serialize_server(server) for server in servers],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/{server_id}", response_model=ServerResponse)
def get_server(
    server_id: int,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> ServerResponse:
    server = database.get(MonitoredServer, server_id)
    if not server:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")
    require_server_access(user, server, database=database)
    return serialize_server(server)


@router.delete("/{server_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_server(
    server_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> None:
    server = database.get(MonitoredServer, server_id)
    if not server:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")
    database.delete(server)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This server is still referenced by a saved command or deployment. Remove those references before deleting it.",
        ) from None


@router.patch("/{server_id}", response_model=ServerResponse)
def update_server_status(
    server_id: int,
    payload: ServerUpdate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> ServerResponse:
    server = database.get(MonitoredServer, server_id)
    if not server:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")
    changes = payload.model_dump(exclude_unset=True)
    previous_address = server.address
    for field, value in changes.items():
        if value is None and field not in {"tags", "group_id"}:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"{field} cannot be null")
    if "name" in changes:
        changes["name"] = (changes["name"] or "").strip()
    if "address" in changes:
        try:
            changes["address"] = str(ipaddress.ip_address((changes["address"] or "").strip()))
        except ValueError:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Enter a valid IPv4 or IPv6 address") from None
    if "description" in changes:
        changes["description"] = (changes["description"] or "").strip()
    if "environment" in changes:
        changes["environment"] = (changes["environment"] or "").strip()
    if "owner" in changes:
        changes["owner"] = (changes["owner"] or "").strip()
    if "tags" in changes:
        changes["tags"] = clean_tags(changes["tags"] or [])
    if changes.get("group_id") is not None and not database.get(ServerGroup, changes["group_id"]):
        raise HTTPException(status_code=404, detail="Server group not found")
    if any(field in changes and not changes[field] for field in ("name", "address")):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Server name and address cannot be blank")
    for field, value in changes.items():
        setattr(server, field, value)
    if "address" in changes and previous_address != server.address:
        server.ssh_host_key_fingerprint = ""
        server.host_key_verification_pending = True
        server.docker_access_status = "unknown"
        server.ssh_sudo_available = None
        server.docker_access_checked_at = None
        invalidate_server_container_snapshot(database, server)
        server.last_ssh_checked_at = None
        server.last_ssh_status = "pending"
        server.last_ssh_error = ""
        server.last_ssh_latency_ms = None
    if "group_id" in changes:
        server.docker_access_status = "unknown"
        server.ssh_sudo_available = None
        server.docker_access_checked_at = None
        invalidate_server_container_snapshot(database, server)
    if changes.get("is_archived"):
        server.is_active = False
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A server with this name already exists") from None
    database.refresh(server)
    return serialize_server(server)
