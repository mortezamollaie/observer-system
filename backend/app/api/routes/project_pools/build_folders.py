"""Creating, resuming, dismissing and deleting project build folders."""

import re
from datetime import timedelta
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.api.deps import get_authenticated_user, get_db
from app.api.routes.project_pools.common import (
    accessible_build_folder_query,
    require_project_idle,
    serialize_build_folder,
)
from app.core.clock import utc_now
from app.db.models.project_pools import ProjectPoolBuildFolder, ProjectPoolDomain, ProjectPoolRepository
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.project_pools.build_folders import BuildFolderPayload, BuildFolderResponse
from app.services.access.servers import require_server_access
from app.services.project_pools.build_cleanup import delete_remote_project_build_folder
from app.services.project_pools.build_folders import create_remote_build_folder
from app.services.project_pools.build_remote import validate_build_root

router = APIRouter(prefix="/api/v1/project-pools/projects", tags=["project-pools"])


@router.post("/build-folders", response_model=BuildFolderResponse, status_code=status.HTTP_201_CREATED)
def create_build_folder(
    payload: BuildFolderPayload,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> BuildFolderResponse:
    project_name = payload.project_name.strip().lower()
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", project_name):
        raise HTTPException(status_code=422, detail="Project name must contain lowercase letters, numbers, and hyphens only.")

    server = database.get(MonitoredServer, payload.server_id)
    if server is None or server.is_archived or server.is_setup_pending:
        raise HTTPException(status_code=404, detail="The selected server is unavailable.")
    require_server_access(current_user, server, "operator", database)
    try:
        build_root = validate_build_root(server.project_pool_build_path or "")
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    repository = database.get(ProjectPoolRepository, payload.repository_id)
    if repository is None:
        raise HTTPException(status_code=404, detail="Repository not found.")

    existing = database.scalar(select(ProjectPoolBuildFolder).where(
        ProjectPoolBuildFolder.server_id == server.id,
        ProjectPoolBuildFolder.project_name == project_name,
    ).with_for_update())
    if existing:
        if not current_user.is_admin and existing.created_by_user_id != current_user.id:
            raise HTTPException(status_code=409, detail="This project name belongs to another account or has no recorded owner on the selected server.")
        if existing.repository_id != repository.id or existing.build_root != build_root or existing.status not in {"creating", "create_failed", "waiting", "retained"}:
            raise HTTPException(status_code=409, detail="This project name already has a tracked build folder on the selected server.")
        if existing.status in {"waiting", "retained"}:
            return serialize_build_folder(existing)
        folder = existing
        database.refresh(folder)
        if folder.created_by_user_id is None:
            folder.created_by_user_id = current_user.id
        try:
            create_remote_build_folder(server, folder)
        except Exception as error:
            message = str(error)[-900:] or "Could not create the build folder on the selected server."
            folder.status = "create_failed"
            folder.last_cleanup_error = message
            database.commit()
            raise HTTPException(status_code=502, detail=message) from error
        folder.status = "waiting"
        folder.created_at = utc_now()
        folder.last_cleanup_error = ""
        database.commit()
        database.refresh(folder)
        return serialize_build_folder(folder)

    folder = ProjectPoolBuildFolder(
        public_id=str(uuid4()),
        created_by_user_id=current_user.id,
        server_id=server.id,
        repository_id=repository.id,
        project_name=project_name,
        build_root=build_root,
        folder_path=f"{build_root.rstrip('/')}/{project_name}",
        status="creating",
    )
    database.add(folder)
    try:
        database.commit()
    except IntegrityError as error:
        database.rollback()
        raise HTTPException(status_code=409, detail="This project name is already tracked on the selected server.") from error
    folder = database.scalar(select(ProjectPoolBuildFolder).where(ProjectPoolBuildFolder.id == folder.id).with_for_update())

    try:
        create_remote_build_folder(server, folder)
    except Exception as error:
        message = str(error)[-900:] or "Could not create the build folder on the selected server."
        folder.status = "create_failed"
        folder.last_cleanup_error = message
        database.commit()
        raise HTTPException(status_code=502, detail=message) from error

    folder.status = "waiting"
    folder.created_at = utc_now()
    folder.last_cleanup_error = ""
    database.commit()
    database.refresh(folder)
    return serialize_build_folder(folder)


@router.get("/build-folders/resumable", response_model=BuildFolderResponse | None)
def get_resumable_build_folder(
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> BuildFolderResponse | None:
    folder = database.scalar(
        select(ProjectPoolBuildFolder)
        .where(
            ProjectPoolBuildFolder.created_by_user_id == current_user.id,
            ProjectPoolBuildFolder.status == "waiting",
            ProjectPoolBuildFolder.build_started_at.is_(None),
            ProjectPoolBuildFolder.container_started_at.is_(None),
            ProjectPoolBuildFolder.created_at >= utc_now() - timedelta(hours=1),
        )
        .order_by(ProjectPoolBuildFolder.created_at.desc(), ProjectPoolBuildFolder.id.desc())
        .limit(1)
    )
    return serialize_build_folder(folder) if folder else None


@router.post("/build-folders/{public_id}/dismiss", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
def dismiss_resumable_build_folder(
    public_id: str,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> Response:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user).with_for_update())
    if folder is None:
        raise HTTPException(status_code=404, detail="The unfinished project setup was not found.")
    if folder.status != "waiting" or folder.build_started_at is not None:
        raise HTTPException(status_code=409, detail="This project setup can no longer be dismissed as unfinished.")
    folder.status = "abandoned"
    database.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/build-folders/{public_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
def delete_cleaned_build_folder_record(
    public_id: str,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> Response:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user).with_for_update())
    if folder is None:
        raise HTTPException(status_code=404, detail="The project was not found.")
    if folder.cleaned_at is None and folder.status != "cleaned":
        raise HTTPException(status_code=409, detail="Only projects with an already deleted folder can be removed from this list.")
    linked_domains = database.scalars(
        select(ProjectPoolDomain).where(ProjectPoolDomain.project_build_folder_id == folder.id)
    ).all()
    if linked_domains:
        server = database.scalar(
            select(MonitoredServer)
            .options(joinedload(MonitoredServer.server_group))
            .where(MonitoredServer.id == folder.server_id)
        )
        if server is None:
            raise HTTPException(status_code=409, detail="The project server is unavailable; its Nginx routes could not be verified or removed.")
        require_server_access(current_user, server, "operator", database)
        try:
            outcome = delete_remote_project_build_folder(server, folder, [domain.domain for domain in linked_domains])
        except Exception as error:
            message = str(error)[-500:] or "Could not remove the project's Nginx routes."
            for domain in linked_domains:
                domain.nginx_status = "failed"
                domain.nginx_error = message
                domain.nginx_log = message
                domain.nginx_updated_at = utc_now()
            database.commit()
            raise HTTPException(status_code=502, detail=message) from error
        if outcome in {"container", "process"}:
            raise HTTPException(status_code=409, detail="A project process or container is still running. Stop it before removing its Nginx routes and record.")
        for domain in linked_domains:
            domain.project_build_folder_id = None
            domain.project_port = None
            domain.nginx_status = "removed"
            domain.nginx_url = ""
            domain.nginx_error = ""
            domain.nginx_log = "Observer-managed Nginx route removed with the deleted project record."
            domain.nginx_updated_at = utc_now()
            domain.is_consumed = False
    database.delete(folder)
    database.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/build-folders/{public_id}/delete", response_model=BuildFolderResponse)
def delete_project_build_folder(
    public_id: str,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> BuildFolderResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user).with_for_update())
    if folder is None:
        raise HTTPException(status_code=404, detail="The project was not found.")
    require_project_idle(folder)
    if folder.status in {"creating", "cleaning"}:
        raise HTTPException(status_code=409, detail="This project is already being created or deleted. Try again when that operation finishes.")

    server = database.scalar(
        select(MonitoredServer)
        .options(joinedload(MonitoredServer.server_group))
        .where(MonitoredServer.id == folder.server_id)
    )
    if server is None:
        raise HTTPException(status_code=409, detail="The project server is unavailable; its folder and Nginx routes cannot be safely removed.")
    require_server_access(current_user, server, "operator", database)

    linked_domains = database.scalars(
        select(ProjectPoolDomain)
        .where(ProjectPoolDomain.project_build_folder_id == folder.id)
        .with_for_update()
    ).all()
    active_route_change = next((domain for domain in linked_domains
                                if domain.nginx_status in {"configuring", "removing"}
                                and domain.nginx_updated_at
                                and domain.nginx_updated_at > utc_now() - timedelta(minutes=15)), None)
    if active_route_change:
        raise HTTPException(status_code=409, detail="A domain route is currently being changed. Try deleting this project again after that operation finishes.")
    domain_states = [(domain, domain.nginx_status) for domain in linked_domains]
    folder.status = "cleaning"
    folder.last_cleanup_attempt_at = utc_now()
    for domain in linked_domains:
        domain.nginx_status = "removing"
        domain.nginx_updated_at = utc_now()
    database.commit()

    try:
        outcome = delete_remote_project_build_folder(server, folder, [domain.domain for domain in linked_domains])
    except Exception as error:
        message = str(error)[-900:] or "Could not remove the project folder and its Nginx routes."
        folder.status = "cleanup_failed"
        folder.last_cleanup_error = message
        for domain, _ in domain_states:
            domain.nginx_status = "failed"
            domain.nginx_error = message[-2000:]
            domain.nginx_log = message[-20000:]
            domain.nginx_updated_at = utc_now()
        database.commit()
        raise HTTPException(status_code=502, detail=message[-500:]) from error

    if outcome in {"container", "process"}:
        folder.status = "retained"
        folder.last_cleanup_error = (
            "A Docker container is still running from this project. Stop it before deletion."
            if outcome == "container"
            else "A process is still running from this project folder. Stop it before deletion."
        )
        if outcome == "container":
            folder.container_started_at = folder.container_started_at or utc_now()
        for domain, previous_domain_status in domain_states:
            domain.nginx_status = previous_domain_status
            domain.nginx_updated_at = utc_now()
        database.commit()
        detail = "A project container is still running. Stop it before deleting the folder and its Nginx routes." if outcome == "container" else "A process is still running from this project folder. Stop it before deleting the folder and its Nginx routes."
        raise HTTPException(status_code=409, detail=detail)

    folder.status = "cleaned"
    folder.cleaned_at = utc_now()
    folder.last_cleanup_error = ""
    for domain, _ in domain_states:
        domain.project_build_folder_id = None
        domain.project_port = None
        domain.nginx_status = "removed"
        domain.nginx_url = ""
        domain.nginx_error = ""
        domain.nginx_log = "Observer-managed Nginx route and project folder removed."
        domain.nginx_updated_at = utc_now()
        domain.is_consumed = False
    database.commit()
    return serialize_build_folder(folder)
