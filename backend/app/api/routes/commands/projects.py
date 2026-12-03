"""Command project listing, creation, updates, conversion, archiving and restore."""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import and_, delete, exists, func, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin, require_feature_access
from app.api.routes.commands.common import (
    lock_command_project,
    project_access_condition,
    project_is_accessible,
    serialize_project,
)
from app.core.clock import utc_now
from app.db.models.commands import (
    ServerCommand,
    ServerCommandFolder,
    ServerCommandProject,
    ServerCommandRun,
    ServerCommandTag,
)
from app.db.models.deployments import AutoDeploymentDelivery, AutoDeploymentProject
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.commands import (
    CommandProjectConversion,
    CommandProjectCreate,
    CommandProjectUpdate,
    MultiServerCommandProjectCreate,
)

router = APIRouter(prefix="/api/v1/command-projects", tags=["server commands"])


@router.get("")
def list_command_projects(
    include_archived: bool = Query(default=False),
    user: User = Depends(require_feature_access("commands")),
    database: Session = Depends(get_db),
) -> list[dict]:
    query = select(ServerCommandProject).order_by(
        ServerCommandProject.updated_at.desc(), ServerCommandProject.id.desc()
    )
    if not include_archived:
        query = query.where(ServerCommandProject.is_archived.is_(False))
    projects = database.scalars(query).all()
    return [
        serialize_project(database, project)
        for project in projects
        if project_is_accessible(user, project, database)
    ]


@router.get("/page")
def list_command_projects_page(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=8, ge=1, le=50),
    folder_id: int = Query(default=0, ge=0),
    server_id: int | None = Query(default=None, gt=0),
    tag_id: int | None = Query(default=None, gt=0),
    include_archived: bool = Query(default=False),
    user: User = Depends(require_feature_access("commands")),
    database: Session = Depends(get_db),
) -> dict:
    """Return a filtered command-project page with server-aware access checks."""
    base_conditions = []
    if not include_archived:
        base_conditions.append(ServerCommandProject.is_archived.is_(False))
    access_condition = project_access_condition(user)
    if access_condition is not None:
        base_conditions.append(access_condition)
    filtered_conditions = list(base_conditions)
    if folder_id and not database.get(ServerCommandFolder, folder_id):
        raise HTTPException(status_code=404, detail="Command folder not found")
    filtered_conditions.append(ServerCommandProject.folder_id == folder_id if folder_id else ServerCommandProject.folder_id.is_(None))
    if tag_id is not None:
        filtered_conditions.append(ServerCommandProject.tag_id == tag_id)
    if server_id is not None:
        matching_multi_server_step = exists(
            select(ServerCommand.id).where(
                ServerCommand.project_id == ServerCommandProject.id,
                ServerCommand.is_archived.is_(False),
                ServerCommand.server_id == server_id,
            )
        )
        filtered_conditions.append(or_(
            and_(ServerCommandProject.project_type != "MSC", ServerCommandProject.server_id == server_id),
            and_(ServerCommandProject.project_type == "MSC", matching_multi_server_step),
        ))
    total = database.scalar(
        select(func.count(ServerCommandProject.id)).where(*filtered_conditions)
    ) or 0
    total_pages = max(1, (total + page_size - 1) // page_size)
    effective_page = min(page, total_pages)
    projects = database.scalars(
        select(ServerCommandProject)
        .where(*filtered_conditions)
        .order_by(ServerCommandProject.updated_at.desc(), ServerCommandProject.id.desc())
        .offset((effective_page - 1) * page_size)
        .limit(page_size)
    ).all()
    target_server_ids = select(ServerCommandProject.server_id).where(*base_conditions).union(
        select(ServerCommand.server_id)
        .join(ServerCommandProject, ServerCommandProject.id == ServerCommand.project_id)
        .where(
            *base_conditions,
            ServerCommand.is_archived.is_(False),
            ServerCommand.server_id.is_not(None),
        )
    )
    server_rows = database.execute(
        select(MonitoredServer.id, MonitoredServer.name)
        .where(MonitoredServer.id.in_(target_server_ids))
        .order_by(func.lower(MonitoredServer.name), MonitoredServer.id)
    ).all()
    if user.is_admin:
        tag_rows = database.execute(
            select(ServerCommandTag.id, ServerCommandTag.name)
            .order_by(func.lower(ServerCommandTag.name), ServerCommandTag.id)
        ).all()
    else:
        tag_rows = database.execute(
            select(ServerCommandTag.id, ServerCommandTag.name)
            .where(ServerCommandTag.id.in_(
                select(ServerCommandProject.tag_id)
                .where(*base_conditions, ServerCommandProject.tag_id.is_not(None))
            ))
            .order_by(func.lower(ServerCommandTag.name), ServerCommandTag.id)
        ).all()

    return {
        "items": [serialize_project(database, project) for project in projects],
        "total": total,
        "page": effective_page,
        "page_size": page_size,
        "total_pages": total_pages,
        "servers": [{"id": server_id, "name": name} for server_id, name in server_rows],
        "tags": [{"id": tag_id, "name": name} for tag_id, name in tag_rows],
    }


@router.post("", status_code=status.HTTP_201_CREATED)
def create_command_project(
    payload: CommandProjectCreate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    if payload.folder_id is not None and not database.get(ServerCommandFolder, payload.folder_id):
        raise HTTPException(status_code=404, detail="Command folder not found")
    server = database.get(MonitoredServer, payload.server_id)
    if not server or server.is_archived:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")
    tag = database.get(ServerCommandTag, payload.tag_id) if payload.tag_id is not None else None
    if payload.tag_id is not None and not tag:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command tag not found")
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Project name cannot be blank")
    project = ServerCommandProject(
        project_type="SSC",
        folder_id=payload.folder_id,
        server_id=server.id,
        tag_id=tag.id if tag else None,
        name=name,
        description=payload.description.strip(),
        working_directory=payload.working_directory,
    )
    database.add(project)
    try:
        database.flush()
        database.add_all(
            ServerCommand(
                project_id=project.id,
                name=command.name,
                description=command.description.strip(),
                command_text=command.command_text,
                timeout_seconds=command.timeout_seconds,
                order_index=index,
            )
            for index, command in enumerate(payload.commands)
        )
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A project with this name already exists on this server") from None
    database.refresh(project)
    return serialize_project(database, project)


@router.post("/multi-server", status_code=status.HTTP_201_CREATED)
def create_multi_server_command_project(
    payload: MultiServerCommandProjectCreate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    if payload.folder_id is not None and not database.get(ServerCommandFolder, payload.folder_id):
        raise HTTPException(status_code=404, detail="Command folder not found")
    server_ids = {command.server_id for command in payload.commands}
    servers = {
        server.id: server
        for server in database.scalars(select(MonitoredServer).where(MonitoredServer.id.in_(server_ids))).all()
    }
    if len(servers) != len(server_ids) or any(server.is_archived for server in servers.values()):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="One or more target servers were not found")
    tag = database.get(ServerCommandTag, payload.tag_id) if payload.tag_id is not None else None
    if payload.tag_id is not None and not tag:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command tag not found")
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Project name cannot be blank")

    first_command = payload.commands[0]
    project = ServerCommandProject(
        project_type="MSC",
        folder_id=payload.folder_id,
        server_id=first_command.server_id,
        tag_id=tag.id if tag else None,
        name=name,
        description=payload.description.strip(),
        working_directory=first_command.working_directory,
    )
    database.add(project)
    try:
        database.flush()
        database.add_all(
            ServerCommand(
                project_id=project.id,
                server_id=command.server_id,
                working_directory=command.working_directory,
                name=command.name,
                description=command.description.strip(),
                command_text=command.command_text,
                timeout_seconds=command.timeout_seconds,
                order_index=index,
            )
            for index, command in enumerate(payload.commands)
        )
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A project with this name already exists on its first target server") from None
    database.refresh(project)
    return serialize_project(database, project)


@router.patch("/{project_id}")
def update_command_project(
    project_id: int,
    payload: CommandProjectUpdate,
    current_user: User = Depends(require_feature_access("commands")),
    database: Session = Depends(get_db),
) -> dict:
    project = database.get(ServerCommandProject, project_id)
    if not project or project.is_archived:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command project not found")
    if not project_is_accessible(current_user, project, database):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command project not found")
    if project.project_type == "MSC":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Edit multi-server steps from the project configuration")
    for field, value in payload.model_dump(exclude_unset=True).items():
        if field == "tag_id" and value is not None and not database.get(ServerCommandTag, value):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command tag not found")
        if field == "name":
            value = value.strip()
            if not value:
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Project name cannot be blank")
        if field == "description":
            value = (value or "").strip()
        setattr(project, field, value)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A project with this name already exists on this server") from None
    database.refresh(project)
    return serialize_project(database, project)


@router.delete("/{project_id}")
def delete_command_project(
    project_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, bool]:
    # Serialize deletion with command starts so a worker cannot claim a run
    # after its project and commands have been removed.
    database.execute(
        text("SELECT pg_advisory_xact_lock(CAST(:project_id AS BIGINT))"),
        {"project_id": project_id},
    )
    project = database.get(ServerCommandProject, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command project not found")

    active_run = database.scalar(
        select(ServerCommandRun.id)
        .where(
            ServerCommandRun.project_id == project_id,
            ServerCommandRun.status.in_(["queued", "running", "stopping"]),
        )
        .limit(1)
    )
    if active_run is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Wait until the active command run finishes before deleting this project",
        )

    command_ids = select(ServerCommand.id).where(ServerCommand.project_id == project_id)
    deployment_ids = select(AutoDeploymentProject.id).where(
        or_(
            AutoDeploymentProject.command_project_id == project_id,
            AutoDeploymentProject.command_id.in_(command_ids),
        )
    )
    # Remove dependent integrations and their delivery history before the
    # command rows they reference.
    database.execute(
        delete(AutoDeploymentDelivery).where(AutoDeploymentDelivery.project_id.in_(deployment_ids))
    )
    database.execute(
        delete(AutoDeploymentProject).where(AutoDeploymentProject.id.in_(deployment_ids))
    )
    database.execute(delete(ServerCommandRun).where(ServerCommandRun.project_id == project_id))
    database.execute(delete(ServerCommand).where(ServerCommand.project_id == project_id))
    database.delete(project)
    database.commit()
    return {"ok": True}


@router.post("/{project_id}/convert")
def convert_command_project(
    project_id: int,
    payload: CommandProjectConversion,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    lock_command_project(database, project_id)
    project = database.get(ServerCommandProject, project_id)
    if not project or project.is_archived:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command project not found")
    if project.project_type == payload.target_type:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Command project already uses this mode")

    active_run = database.scalar(
        select(ServerCommandRun.id)
        .where(
            ServerCommandRun.project_id == project_id,
            ServerCommandRun.status.in_(["queued", "running", "stopping"]),
        )
        .limit(1)
    )
    if active_run is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Wait until the active command run finishes before changing project mode",
        )

    commands = database.scalars(
        select(ServerCommand)
        .where(
            ServerCommand.project_id == project_id,
            ServerCommand.is_archived.is_(False),
        )
        .order_by(ServerCommand.order_index, ServerCommand.id)
    ).all()
    if not commands:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Add and save at least one command before changing project mode",
        )

    if payload.target_type == "MSC":
        server = database.get(MonitoredServer, project.server_id)
        if not server:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project server not found")
        project.project_type = "MSC"
        for command in commands:
            command.server_id = project.server_id
            command.working_directory = project.working_directory
    else:
        server_ids = {command.server_id or project.server_id for command in commands}
        working_directories = {command.working_directory or project.working_directory for command in commands}
        if len(server_ids) != 1:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Every command must target the same server before converting to single-server mode",
            )
        if len(working_directories) != 1:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Every command must use the same working directory before converting to single-server mode",
            )
        server_id = next(iter(server_ids))
        working_directory = next(iter(working_directories))
        if not server_id or not working_directory:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Command server settings are incomplete")
        server = database.get(MonitoredServer, server_id)
        if not server:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command server not found")
        project.project_type = "SSC"
        project.server_id = server_id
        project.working_directory = working_directory
        for command in commands:
            command.server_id = None
            command.working_directory = None

    project.updated_at = utc_now()
    database.commit()
    database.refresh(project)
    return serialize_project(database, project)


@router.post("/{project_id}/restore")
def restore_command_project(
    project_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    project = database.get(ServerCommandProject, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command project not found")
    project.is_archived = False
    project.updated_at = utc_now()
    database.commit()
    database.refresh(project)
    return serialize_project(database, project)
