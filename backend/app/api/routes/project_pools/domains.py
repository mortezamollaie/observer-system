"""Project pool domains: CRUD, DNS checks and releasing project routes."""

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_authenticated_user, get_db, require_admin
from app.core.clock import utc_now
from app.db.models.project_pools import ProjectPoolBuildFolder, ProjectPoolDomain, ProjectPoolEnvironment
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.project_pools.domains import DomainPageResponse, DomainPayload, DomainResponse
from app.services.access.servers import can_access_server, require_server_access
from app.services.project_pools.domain_binding import remove_project_domain_route
from app.services.project_pools.domains import check_domain_binding

router = APIRouter(prefix="/api/v1/project-pools/domains", tags=["project-pools"])


def serialize_domain(domain: ProjectPoolDomain) -> DomainResponse:
    return DomainResponse(
        id=domain.id,
        title=domain.title,
        domain=domain.domain,
        server_id=domain.server_id,
        server_name=domain.server.name if domain.server else "",
        server_address=domain.server.address if domain.server else "",
        is_active=domain.is_active,
        is_consumed=domain.is_consumed,
        binding_status=domain.binding_status if domain.server_id is not None else "server_unavailable",
        observed_ips=domain.observed_ips or [],
        binding_error=(domain.binding_error or ("The selected server is no longer available." if domain.server_id is None else "")),
        binding_checked_at=domain.binding_checked_at,
        project_name=domain.project_build_folder.project_name if domain.project_build_folder else "",
        project_port=domain.project_port,
        nginx_status=domain.nginx_status,
        nginx_url=domain.nginx_url,
        nginx_error=domain.nginx_error,
        created_at=domain.created_at,
    )


@router.get("/servers")
def list_project_pool_servers(
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> list[dict[str, int | str]]:
    servers = database.scalars(
        select(MonitoredServer)
        .where(MonitoredServer.is_archived.is_(False), MonitoredServer.is_setup_pending.is_(False))
        .order_by(MonitoredServer.name, MonitoredServer.id)
    ).all()
    return [
        {"id": server.id, "name": server.name, "address": server.address,
         "build_path": server.project_pool_build_path or ""}
        for server in servers
        if (server.project_pool_build_path or "").strip()
        and can_access_server(current_user, server, "operator", database)
    ]


@router.get("/page", response_model=DomainPageResponse)
def list_domains(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=50),
    search: str = Query(default="", max_length=200),
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> DomainPageResponse:
    statement = select(ProjectPoolDomain)
    count_statement = select(func.count(ProjectPoolDomain.id))
    query = search.strip()
    if query:
        pattern = f"%{query}%"
        matching = or_(ProjectPoolDomain.title.ilike(pattern), ProjectPoolDomain.domain.ilike(pattern))
        statement = statement.where(matching)
        count_statement = count_statement.where(matching)

    total = database.scalar(count_statement) or 0
    domains = database.scalars(
        statement.order_by(ProjectPoolDomain.created_at.desc(), ProjectPoolDomain.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return DomainPageResponse(
        items=[serialize_domain(domain) for domain in domains],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=DomainResponse, status_code=status.HTTP_201_CREATED)
def create_domain(
    payload: DomainPayload,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> DomainResponse:
    server = database.get(MonitoredServer, payload.server_id)
    if server is None or server.is_archived or server.is_setup_pending:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Select an available server.")
    domain = ProjectPoolDomain(**payload.model_dump())
    database.add(domain)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This domain is already registered.") from None
    database.refresh(domain)
    check_domain_binding(domain, database)
    return serialize_domain(domain)


@router.put("/{domain_id}", response_model=DomainResponse)
def update_domain(
    domain_id: int,
    payload: DomainPayload,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> DomainResponse:
    domain = database.get(ProjectPoolDomain, domain_id)
    if domain is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Domain not found.")
    in_use = database.scalar(select(ProjectPoolEnvironment.id).where(
        ProjectPoolEnvironment.domain_id == domain_id,
        ProjectPoolEnvironment.status.not_in(["deleted", "failed"]),
    ).limit(1))
    has_project_route = domain.project_build_folder_id is not None
    server = database.get(MonitoredServer, payload.server_id)
    if server is None or server.is_archived or server.is_setup_pending:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Select an available server.")
    binding_target_changed = domain.domain != payload.domain or domain.server_id != payload.server_id
    if has_project_route and (
        (domain.is_consumed and payload.is_consumed is False) or not payload.is_active or binding_target_changed
    ):
        raise HTTPException(status_code=409, detail="Remove the project's Nginx route before changing its domain, server, or consumed state.")
    if in_use and (payload.is_consumed is False or not payload.is_active or binding_target_changed):
        raise HTTPException(status_code=409, detail="This domain is leased to an active environment and cannot be changed or made available.")
    for field, value in payload.model_dump().items():
        setattr(domain, field, value)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This domain is already registered.") from None
    database.refresh(domain)
    if binding_target_changed:
        check_domain_binding(domain, database)
    return serialize_domain(domain)


@router.post("/{domain_id}/check", response_model=DomainResponse)
def check_domain(
    domain_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> DomainResponse:
    domain = database.get(ProjectPoolDomain, domain_id)
    if domain is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Domain not found.")
    return serialize_domain(check_domain_binding(domain, database))


@router.delete("/{domain_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
def delete_domain(
    domain_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> Response:
    domain = database.get(ProjectPoolDomain, domain_id)
    if domain is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Domain not found.")
    in_use = database.scalar(select(ProjectPoolEnvironment.id).where(
        ProjectPoolEnvironment.domain_id == domain_id,
        ProjectPoolEnvironment.status.not_in(["deleted", "failed"]),
    ).limit(1))
    if in_use:
        raise HTTPException(status_code=409, detail="Stop the active environment before deleting this domain.")
    if domain.project_build_folder_id is not None:
        raise HTTPException(status_code=409, detail="Remove the project's Nginx route before deleting this domain.")
    database.delete(domain)
    database.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{domain_id}/release-project-route", response_model=DomainResponse)
def release_project_route(
    domain_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> DomainResponse:
    domain = database.scalar(select(ProjectPoolDomain).where(
        ProjectPoolDomain.id == domain_id
    ).with_for_update())
    if domain is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Domain not found.")
    if domain.project_build_folder_id is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This domain has no project route to remove.")
    if domain.nginx_status in {"configuring", "removing"}:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Wait for the current domain operation to finish.")
    folder = database.get(ProjectPoolBuildFolder, domain.project_build_folder_id)
    server = database.get(MonitoredServer, domain.server_id) if domain.server_id else None
    if folder is None or server is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Restore the project folder and server before removing its Nginx route.")
    require_server_access(_, server, "operator", database)
    was_consumed = domain.is_consumed
    domain.nginx_status = "removing"
    domain.nginx_updated_at = utc_now()
    database.commit()
    try:
        operation_log = remove_project_domain_route(server, folder, domain)
    except Exception as error:
        database.rollback()
        domain = database.get(ProjectPoolDomain, domain_id)
        message = str(error)[-1600:] or "Could not remove the project's Nginx route."
        if domain:
            domain.nginx_status = "failed"
            domain.is_consumed = was_consumed
            domain.nginx_error = message[-2000:]
            domain.nginx_log = message[-20000:]
            domain.nginx_updated_at = utc_now()
            database.commit()
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=message) from error
    domain = database.get(ProjectPoolDomain, domain_id)
    if domain is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Domain not found.")
    domain.project_build_folder_id = None
    domain.project_port = None
    domain.nginx_status = "removed"
    domain.nginx_url = ""
    domain.nginx_error = ""
    domain.nginx_log = operation_log[-20000:]
    domain.nginx_updated_at = utc_now()
    domain.is_consumed = False
    database.commit()
    return serialize_domain(domain)
