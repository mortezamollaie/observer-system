"""Containers workspace: inventory listing, details and refresh."""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_feature_access, require_feature_resource
from app.db.models.servers import MonitoredServer, ServerContainer
from app.db.models.users import User
from app.schemas.containers import (
    ContainerInfoResponse,
    ContainerListResponse,
    ContainerRefreshResponse,
    ContainerServerResponse,
)
from app.services.access.features import container_permission_key, feature_permission_values
from app.services.access.servers import can_access_server
from app.services.servers.checks import check_server_connection

router = APIRouter(prefix="/api/v1/containers", tags=["containers"])


def serialize_server(server: MonitoredServer, user: User, database: Session) -> ContainerServerResponse:
    return ContainerServerResponse(
        id=server.id,
        name=server.name,
        address=server.address,
        is_active=server.is_active,
        sync_status=server.container_sync_status,
        sync_checked_at=server.container_sync_checked_at,
        sync_last_success_at=server.container_sync_last_success_at,
        sync_error=server.container_sync_error,
        can_view_logs=True,
        # Matches the container terminal WebSocket, which needs Maintainer on the server.
        can_open_terminal=can_access_server(user, server, "maintainer", database),
    )


def serialize_container(container: ServerContainer, server_name: str, server_address: str) -> ContainerInfoResponse:
    return ContainerInfoResponse(
        id=container.id,
        server_id=container.server_id,
        server_name=server_name,
        server_address=server_address,
        container_id=container.container_id,
        name=container.name,
        image=container.image,
        command=container.command,
        created=container.created,
        running_for=container.running_for,
        ports=container.ports,
        state=container.state,
        status=container.status,
        size=container.size,
        labels=container.labels,
        mounts=container.mounts,
        networks=container.networks,
        local_volumes=container.local_volumes,
        docker_ps_info=container.docker_ps_info or {},
        first_seen_at=container.first_seen_at,
        last_seen_at=container.last_seen_at,
    )


def selected_container_pairs(user: User) -> set[tuple[int, str]] | None:
    if user.is_admin:
        return None
    values = feature_permission_values(user, "containers")
    if "*" in values:
        return None
    pairs = set()
    for value in values:
        server_id, separator, container_id = value.partition(":")
        if separator and server_id.isdigit() and container_id:
            pairs.add((int(server_id), container_id))
    return pairs


@router.get("", response_model=ContainerListResponse)
def list_containers(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=8, ge=1, le=100),
    server_id: int | None = Query(default=None, gt=0),
    user: User = Depends(require_feature_access("containers")),
    database: Session = Depends(get_db),
) -> ContainerListResponse:
    permitted_pairs = selected_container_pairs(user)
    if permitted_pairs == set():
        if server_id is not None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")
        return ContainerListResponse(containers=[], servers=[], total=0, page=1, page_size=page_size, total_pages=1)
    server_query = select(MonitoredServer).where(
        MonitoredServer.is_archived.is_(False),
        MonitoredServer.is_setup_pending.is_(False),
    )
    if permitted_pairs is not None:
        server_query = server_query.where(MonitoredServer.id.in_({pair[0] for pair in permitted_pairs}))
    servers = database.scalars(server_query.order_by(MonitoredServer.name)).all()
    server_ids = [server.id for server in servers]
    if server_id is not None and server_id not in server_ids:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")
    if not server_ids:
        return ContainerListResponse(containers=[], servers=[], total=0, page=1, page_size=page_size, total_pages=1)

    container_query = (
        select(ServerContainer, MonitoredServer.name, MonitoredServer.address)
        .join(MonitoredServer, MonitoredServer.id == ServerContainer.server_id)
        .where(ServerContainer.server_id.in_(server_ids))
    )
    count_query = (
        select(func.count(ServerContainer.id))
        .join(MonitoredServer, MonitoredServer.id == ServerContainer.server_id)
        .where(ServerContainer.server_id.in_(server_ids))
    )
    if server_id is not None:
        container_query = container_query.where(ServerContainer.server_id == server_id)
        count_query = count_query.where(ServerContainer.server_id == server_id)
    if permitted_pairs is not None:
        allowed_container_condition = or_(*[
            and_(ServerContainer.server_id == allowed_server_id, ServerContainer.container_id == allowed_container_id)
            for allowed_server_id, allowed_container_id in permitted_pairs
        ])
        container_query = container_query.where(allowed_container_condition)
        count_query = count_query.where(allowed_container_condition)
    total = database.scalar(count_query) or 0
    total_pages = max(1, (total + page_size - 1) // page_size)
    effective_page = min(page, total_pages)
    rows = database.execute(
        container_query
        .order_by(MonitoredServer.name, ServerContainer.name, ServerContainer.id)
        .offset((effective_page - 1) * page_size)
        .limit(page_size)
    ).all()
    containers = [serialize_container(container, server_name, server_address) for container, server_name, server_address in rows]
    return ContainerListResponse(
        containers=containers,
        servers=[serialize_server(server, user, database) for server in servers],
        total=total,
        page=effective_page,
        page_size=page_size,
        total_pages=total_pages,
    )


@router.get("/servers/{server_id}/containers/{container_id}", response_model=ContainerInfoResponse)
def get_container(
    server_id: int,
    container_id: str,
    user: User = Depends(require_feature_access("containers")),
    database: Session = Depends(get_db),
) -> ContainerInfoResponse:
    server = database.get(MonitoredServer, server_id)
    if not server or server.is_archived or server.is_setup_pending:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Container not found")
    container = database.scalar(
        select(ServerContainer).where(
            ServerContainer.server_id == server_id,
            ServerContainer.container_id == container_id,
        )
    )
    if not container:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Container not found")
    require_feature_resource(user, "containers", container_permission_key(server_id, container_id))
    return serialize_container(container, server.name, server.address)


@router.post("/servers/{server_id}/refresh", response_model=ContainerRefreshResponse)
def refresh_server_containers(
    server_id: int,
    user: User = Depends(require_feature_access("containers")),
    database: Session = Depends(get_db),
) -> ContainerRefreshResponse:
    server = database.get(MonitoredServer, server_id)
    if not server or server.is_archived or server.is_setup_pending:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")
    permitted_pairs = selected_container_pairs(user)
    if permitted_pairs is not None and not any(allowed_server_id == server_id for allowed_server_id, _ in permitted_pairs):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")
    try:
        check_server_connection(
            server_id,
            collect_metrics=False,
            require_host_key_pin=True,
            sample_source="manual",
            collect_containers=True,
        )
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error

    database.refresh(server)
    count_query = select(func.count(ServerContainer.id)).where(ServerContainer.server_id == server_id)
    if permitted_pairs is not None:
        allowed_ids = [container_id for allowed_server_id, container_id in permitted_pairs if allowed_server_id == server_id]
        count_query = count_query.where(ServerContainer.container_id.in_(allowed_ids))
    container_count = database.scalar(count_query) or 0
    return ContainerRefreshResponse(
        server_id=server.id,
        sync_status=server.container_sync_status,
        sync_checked_at=server.container_sync_checked_at,
        sync_last_success_at=server.container_sync_last_success_at,
        sync_error=server.container_sync_error,
        container_count=container_count,
    )
