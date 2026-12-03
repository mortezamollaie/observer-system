"""Binding a project's published port to a domain through Nginx."""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.api.deps import get_authenticated_user, get_db
from app.api.routes.project_pools.common import accessible_build_folder_query, require_project_idle
from app.core.clock import utc_now
from app.db.models.project_pools import ProjectPoolDomain, ProjectPoolEnvironment
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.project_pools.domain_binding import (
    ProjectDomainBindingSummary,
    ProjectDomainBindPayload,
    ProjectDomainBindResponse,
    ProjectDomainOption,
    ProjectDomainStepResponse,
)
from app.services.access.servers import require_server_access
from app.services.project_pools.domain_binding import (
    ProjectDomainSetupError,
    configure_project_domain,
    project_port_sort_key,
    project_port_upstream,
)
from app.services.project_pools.domains import resolve_host_addresses

router = APIRouter(prefix="/api/v1/project-pools/projects", tags=["project-pools"])


def _serialize_project_domain_binding(domain: ProjectPoolDomain) -> ProjectDomainBindingSummary:
    return ProjectDomainBindingSummary(
        domain_id=domain.id,
        domain_title=domain.title,
        domain=domain.domain,
        port=domain.project_port,
        status=domain.nginx_status,
        url=domain.nginx_url,
        error=domain.nginx_error,
        log=domain.nginx_log,
        updated_at=domain.nginx_updated_at,
    )


@router.get("/build-folders/{public_id}/domain-binding", response_model=ProjectDomainStepResponse)
def get_project_domain_step(
    public_id: str,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> ProjectDomainStepResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user))
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    if not folder.pulled_at or folder.cleaned_at is not None:
        raise HTTPException(status_code=409, detail="Pull the project branch and keep its folder before connecting a domain.")
    server = database.scalar(select(MonitoredServer).options(joinedload(MonitoredServer.server_group)).where(
        MonitoredServer.id == folder.server_id
    ))
    if server is None:
        raise HTTPException(status_code=404, detail="The selected server is no longer available.")
    require_server_access(current_user, server, "operator", database)

    records = folder.detected_ports or []
    ports = []
    for record in records:
        try:
            port = int(record.get("port", 0))
        except (AttributeError, TypeError, ValueError):
            continue
        if not 1 <= port <= 65535 or str(record.get("protocol", "TCP")).upper() != "TCP":
            continue
        upstream_host = project_port_upstream(record)
        port_item = {
            "port": port,
            "bind_address": str(record.get("bind_address", "")),
            "service": str(record.get("service", "")),
            "source": str(record.get("source", "")),
            "eligible": upstream_host is not None,
            "upstream_host": upstream_host or "",
        }
        try:
            container_port = int(record.get("container_port", 0))
        except (TypeError, ValueError):
            container_port = 0
        if 1 <= container_port <= 65535:
            port_item["container_port"] = container_port
        ports.append(port_item)
    ports.sort(key=lambda item: (int(item["port"]), *project_port_sort_key(item)))

    current_domains = database.scalars(
        select(ProjectPoolDomain)
        .where(ProjectPoolDomain.project_build_folder_id == folder.id)
        .order_by(ProjectPoolDomain.nginx_updated_at.desc().nullslast(), ProjectPoolDomain.id.desc())
    ).all()
    binding = _serialize_project_domain_binding(current_domains[0]) if current_domains else None
    candidates = database.scalars(
        select(ProjectPoolDomain)
        .where(
            ProjectPoolDomain.server_id == folder.server_id,
            ProjectPoolDomain.is_active.is_(True),
            ProjectPoolDomain.binding_status == "bound",
        )
        .order_by(ProjectPoolDomain.title, ProjectPoolDomain.domain)
    ).all()
    domains = []
    for domain in candidates:
        belongs_to_this_project = domain.project_build_folder_id == folder.id
        if domain.is_consumed and not belongs_to_this_project:
            continue
        if domain.project_build_folder_id is not None and not belongs_to_this_project:
            continue
        if domain.nginx_status in {"configuring", "success"} and not belongs_to_this_project:
            continue
        domains.append(ProjectDomainOption(
            id=domain.id,
            title=domain.title,
            domain=domain.domain,
            server_name=server.name,
            server_address=server.address,
        ))

    return ProjectDomainStepResponse(
        project_name=folder.project_name,
        folder_path=folder.folder_path,
        server_name=server.name,
        server_address=server.address,
        ports=ports,
        ports_checked_at=folder.ports_checked_at,
        port_scan_warning=folder.port_scan_warning,
        domains=domains,
        binding=binding,
    )


@router.post("/build-folders/{public_id}/domain-binding", response_model=ProjectDomainBindResponse)
def bind_project_domain(
    public_id: str,
    payload: ProjectDomainBindPayload,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> ProjectDomainBindResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user).with_for_update())
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    require_project_idle(folder)
    if not folder.pulled_at or folder.cleaned_at is not None or folder.status not in {"waiting", "retained"}:
        raise HTTPException(status_code=409, detail="This project is not ready to connect a domain.")
    server = database.scalar(select(MonitoredServer).options(joinedload(MonitoredServer.server_group)).where(
        MonitoredServer.id == folder.server_id
    ))
    if server is None:
        raise HTTPException(status_code=404, detail="The selected server is no longer available.")
    require_server_access(current_user, server, "operator", database)
    domain = database.scalar(
        select(ProjectPoolDomain).where(ProjectPoolDomain.id == payload.domain_id).with_for_update()
    )
    if domain is None:
        raise HTTPException(status_code=404, detail="The selected domain was not found.")
    belongs_to_this_project = domain.project_build_folder_id == folder.id
    if domain.server_id != folder.server_id:
        raise HTTPException(status_code=409, detail="Choose a domain registered on the same server as this project.")
    if not domain.is_active or domain.binding_status != "bound":
        raise HTTPException(status_code=409, detail="The domain must be active and point to this server before it can be connected.")
    if domain.is_consumed and not belongs_to_this_project:
        raise HTTPException(status_code=409, detail="This domain is already consumed by another project.")
    if domain.project_build_folder_id is not None and not belongs_to_this_project:
        raise HTTPException(status_code=409, detail="This domain already has a project route configured.")
    if domain.nginx_status == "success" and belongs_to_this_project:
        if domain.project_port != payload.port:
            raise HTTPException(status_code=409, detail="This project already has a domain route. Remove that route before changing its port.")
        return ProjectDomainBindResponse(
            domain_id=domain.id,
            domain_title=domain.title,
            domain=domain.domain,
            port=domain.project_port,
            status=domain.nginx_status,
            url=domain.nginx_url,
            error=domain.nginx_error,
            log=domain.nginx_log,
            updated_at=domain.nginx_updated_at,
        )
    if domain.nginx_status in {"configuring", "removing"} and belongs_to_this_project and domain.nginx_updated_at:
        if domain.nginx_updated_at > utc_now() - timedelta(minutes=15):
            raise HTTPException(status_code=409, detail="This domain route is already being configured. Refresh the page for its status.")
    active_environment_id = database.scalar(select(ProjectPoolEnvironment.id).where(
        ProjectPoolEnvironment.domain_id == domain.id,
        ProjectPoolEnvironment.status.not_in(["deleted", "failed"]),
    ).limit(1))
    if active_environment_id:
        raise HTTPException(status_code=409, detail="This domain is already assigned to an active environment.")
    try:
        domain_addresses = set(resolve_host_addresses(domain.domain))
        server_addresses = set(resolve_host_addresses(server.address))
    except (OSError, UnicodeError) as error:
        raise HTTPException(status_code=409, detail="Could not verify the domain DNS. Check its DNS records and try again.") from error
    if not domain_addresses.intersection(server_addresses):
        raise HTTPException(status_code=409, detail="The domain no longer resolves to this server. Check its DNS binding first.")

    domain.project_build_folder_id = folder.id
    domain.project_port = payload.port
    domain.nginx_status = "configuring"
    domain.nginx_url = f"https://{domain.domain}"
    domain.nginx_error = ""
    domain.nginx_log = "Checking the project listener, Nginx configuration, and HTTPS certificate."
    domain.nginx_updated_at = utc_now()
    database.commit()

    try:
        operation_log = configure_project_domain(server, folder, domain, payload.port)
    except ProjectDomainSetupError as error:
        database.rollback()
        domain = database.get(ProjectPoolDomain, payload.domain_id)
        if domain:
            domain.nginx_status = "failed"
            domain.is_consumed = False
            domain.nginx_error = str(error)[-2000:]
            domain.nginx_log = error.log[-20000:]
            domain.nginx_updated_at = utc_now()
            database.commit()
        raise HTTPException(status_code=502, detail=str(error)[-1000:]) from error
    except Exception as error:
        database.rollback()
        domain = database.get(ProjectPoolDomain, payload.domain_id)
        message = str(error)[-1000:] or "Could not configure the Nginx route for this domain."
        if domain:
            domain.nginx_status = "failed"
            domain.is_consumed = False
            domain.nginx_error = message[-2000:]
            domain.nginx_log = message[-20000:]
            domain.nginx_updated_at = utc_now()
            database.commit()
        raise HTTPException(status_code=502, detail=message) from error

    domain = database.get(ProjectPoolDomain, payload.domain_id)
    if domain is None:
        raise HTTPException(status_code=404, detail="The domain was removed while its route was being configured.")
    domain.nginx_status = "success"
    domain.is_consumed = True
    domain.nginx_error = ""
    domain.nginx_log = operation_log[-20000:]
    domain.nginx_updated_at = utc_now()
    database.commit()
    return ProjectDomainBindResponse(
        domain_id=domain.id,
        domain_title=domain.title,
        domain=domain.domain,
        port=payload.port,
        status=domain.nginx_status,
        url=domain.nginx_url,
        error=domain.nginx_error,
        log=domain.nginx_log,
        updated_at=domain.nginx_updated_at,
    )
