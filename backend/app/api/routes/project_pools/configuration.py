"""Project pool server configuration: Swarm status and build paths."""

from concurrent.futures import ThreadPoolExecutor

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.api.deps import get_db, require_admin
from app.core.clock import utc_now
from app.db.models.project_pools import ProjectPoolBuildFolder, ProjectPoolDomain
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.project_pools.environments import ProjectPoolBuildPathPayload
from app.services.project_pools.swarm_status import inspect_server_swarm

router = APIRouter(prefix="/api/v1/project-pools", tags=["project-pools"])


@router.get("/configuration/servers")
def get_configuration_server_swarm_status(
    _user: User = Depends(require_admin), database: Session = Depends(get_db),
):
    servers = list(database.scalars(
        select(MonitoredServer).options(selectinload(MonitoredServer.server_group))
        .where(MonitoredServer.is_archived.is_(False)).order_by(MonitoredServer.name)
    ).all())
    if servers:
        with ThreadPoolExecutor(max_workers=min(5, len(servers))) as pool:
            states = list(pool.map(inspect_server_swarm, servers))
    else:
        states = []
    state_by_server_id = {server.id: state for server, state in zip(servers, states)}

    assigned_domain = (
        select(ProjectPoolDomain.domain)
        .where(ProjectPoolDomain.project_build_folder_id == ProjectPoolBuildFolder.id)
        .order_by(ProjectPoolDomain.nginx_updated_at.desc().nullslast(), ProjectPoolDomain.id.desc())
        .limit(1)
        .correlate(ProjectPoolBuildFolder)
        .scalar_subquery()
    )
    tracked_projects = database.execute(
        select(
            ProjectPoolBuildFolder,
            MonitoredServer.name,
            MonitoredServer.address,
            assigned_domain,
        )
        .join(MonitoredServer, MonitoredServer.id == ProjectPoolBuildFolder.server_id)
        .where(
            ProjectPoolBuildFolder.cleaned_at.is_(None),
            MonitoredServer.is_archived.is_(False),
        )
        .order_by(ProjectPoolBuildFolder.created_at.desc(), ProjectPoolBuildFolder.id.desc())
    ).all()

    running_projects = []
    unavailable_servers = {}
    for folder, server_name, server_address, domain in tracked_projects:
        state = state_by_server_id.get(folder.server_id)
        if state is None or state["container_scan_status"] != "complete":
            unavailable_servers[folder.server_id] = {
                "server_id": folder.server_id,
                "server_name": server_name,
            }
            continue
        containers = [
            {"name": container["name"], "status": container["status"]}
            for container in state["running_containers"]
            if container["folder_path"] == folder.folder_path or container["public_id"] == folder.public_id
        ]
        if not containers:
            continue
        running_projects.append({
            "public_id": folder.public_id,
            "project_name": folder.project_name,
            "folder_path": folder.folder_path,
            "server_name": server_name,
            "server_address": server_address,
            "assigned_domain": domain,
            "containers": containers,
            "container_count": len(containers),
        })

    return {
        "servers": [
            {
                "id": server.id,
                "name": server.name,
                "address": server.address,
                "build_path": server.project_pool_build_path,
                "status": state["status"],
                "detail": state["detail"],
                "container_scan_status": state["container_scan_status"],
            }
            for server, state in zip(servers, states)
        ],
        "running_projects": running_projects,
        "running_project_count": len(running_projects),
        "running_container_count": sum(project["container_count"] for project in running_projects),
        "tracked_project_count": len(tracked_projects),
        "scan_unavailable_servers": list(unavailable_servers.values()),
        "checked_at": utc_now(),
    }


@router.put("/configuration/servers/{server_id}/build-path")
def update_configuration_server_build_path(
    server_id: int, payload: ProjectPoolBuildPathPayload,
    _user: User = Depends(require_admin), database: Session = Depends(get_db),
):
    server = database.get(MonitoredServer, server_id)
    if not server or server.is_archived:
        raise HTTPException(status_code=404, detail="Server not found.")
    server.project_pool_build_path = payload.build_path
    database.commit()
    return {"server_id": server.id, "build_path": server.project_pool_build_path}
