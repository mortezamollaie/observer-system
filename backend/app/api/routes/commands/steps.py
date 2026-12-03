"""Editing a project's steps: full configuration replace, single step edits, archiving and ordering."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin, require_feature_access
from app.api.routes.commands.common import (
    ensure_steps_are_not_deployed,
    ensure_templates_are_not_deployed,
    lock_command_project,
    project_is_accessible,
    project_server_ids,
    require_operator_on_servers,
    serialize_command,
    serialize_project,
)
from app.core.clock import utc_now
from app.db.models.commands import ServerCommand, ServerCommandProject, ServerCommandTag
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.commands import CommandCreate, CommandOrder, CommandProjectConfiguration, CommandUpdate

router = APIRouter(prefix="/api/v1/command-projects", tags=["server commands"])


@router.put("/{project_id}/configuration")
def replace_command_project_configuration(
    project_id: int,
    payload: CommandProjectConfiguration,
    current_user: User = Depends(require_feature_access("commands")),
    database: Session = Depends(get_db),
) -> dict:
    project = database.get(ServerCommandProject, project_id)
    if not project or project.is_archived:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command project not found")
    if not project_is_accessible(current_user, project, database):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command project not found")
    lock_command_project(database, project_id)
    ensure_templates_are_not_deployed(
        database,
        project_id,
        [command.command_text for command in payload.commands],
    )
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Project name cannot be blank")

    current_commands = database.scalars(
        select(ServerCommand).where(
            ServerCommand.project_id == project_id,
            ServerCommand.is_archived.is_(False),
        )
    ).all()
    current_by_id = {command.id: command for command in current_commands}
    requested_ids = [command.id for command in payload.commands if command.id is not None]
    if len(requested_ids) != len(set(requested_ids)) or any(command_id not in current_by_id for command_id in requested_ids):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Commands must belong to this project and appear once")
    if not current_user.is_admin and (any(command.id is None for command in payload.commands) or set(requested_ids) != set(current_by_id)):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Assigned users can edit existing commands but cannot add or remove steps")
    ensure_steps_are_not_deployed(database, project_id, sorted(set(current_by_id) - set(requested_ids)))
    if not current_user.is_admin and project.project_type == "MSC":
        if any(
            current_by_id[command.id].server_id != command.server_id
            for command in payload.commands
            if command.id is not None
        ):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Assigned users cannot change command target servers")
    if (
        not current_user.is_admin
        and project.project_type != "MSC"
        and payload.server_id is not None
        and payload.server_id != project.server_id
    ):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Assigned users cannot change the target server")

    changes_execution = (
        any(
            current_by_id[command.id].command_text != command.command_text
            or current_by_id[command.id].timeout_seconds != command.timeout_seconds
            or (project.project_type == "MSC" and current_by_id[command.id].working_directory != command.working_directory)
            for command in payload.commands
            if command.id is not None
        )
        or (project.project_type != "MSC" and payload.working_directory != project.working_directory)
        or [command.id for command in payload.commands] != [
            command.id for command in sorted(current_commands, key=lambda item: item.order_index)
        ]
    )
    if changes_execution:
        require_operator_on_servers(current_user, project_server_ids(database, project), database)

    project.name = name
    project.description = payload.description.strip()
    if project.project_type == "MSC":
        if any(command.server_id is None or not command.working_directory for command in payload.commands):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Every multi-server step needs a target server and working directory")
        target_server_ids = {command.server_id for command in payload.commands}
        target_servers = {
            server.id: server
            for server in database.scalars(select(MonitoredServer).where(MonitoredServer.id.in_(target_server_ids))).all()
        }
        if len(target_servers) != len(target_server_ids) or any(server.is_archived for server in target_servers.values()):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="One or more target servers were not found")
        project.server_id = payload.commands[0].server_id
        project.working_directory = payload.commands[0].working_directory
    else:
        if payload.server_id is not None and payload.server_id != project.server_id:
            target_server = database.get(MonitoredServer, payload.server_id)
            if not target_server or target_server.is_archived:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target server not found")
            project.server_id = target_server.id
        project.working_directory = payload.working_directory
    if "tag_id" in payload.model_fields_set:
        if payload.tag_id is not None and not database.get(ServerCommandTag, payload.tag_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command tag not found")
        project.tag_id = payload.tag_id
    project.updated_at = utc_now()
    kept_ids = set(requested_ids)
    for index, command_payload in enumerate(payload.commands):
        command = current_by_id.get(command_payload.id) if command_payload.id is not None else None
        if command is None:
            command = ServerCommand(project_id=project_id)
            database.add(command)
        command.name = command_payload.name
        command.description = command_payload.description.strip()
        command.command_text = command_payload.command_text
        command.timeout_seconds = command_payload.timeout_seconds
        command.order_index = index
        if project.project_type == "MSC":
            command.server_id = command_payload.server_id
            command.working_directory = command_payload.working_directory
        else:
            command.server_id = None
            command.working_directory = None
    for command in current_commands:
        if command.id not in kept_ids:
            command.is_archived = True

    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A project with this name already exists on this server") from None
    database.refresh(project)
    return serialize_project(database, project)


@router.post("/{project_id}/commands", status_code=status.HTTP_201_CREATED)
def create_command(
    project_id: int,
    payload: CommandCreate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    project = database.get(ServerCommandProject, project_id)
    if not project or project.is_archived:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command project not found")
    if project.project_type == "MSC":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Add multi-server steps from the project configuration")
    lock_command_project(database, project_id)
    active_commands = database.scalars(select(ServerCommand).where(
        ServerCommand.project_id == project_id,
        ServerCommand.is_archived.is_(False),
    )).all()
    ensure_templates_are_not_deployed(
        database,
        project_id,
        [command.command_text for command in active_commands] + [payload.command_text],
    )
    if len(active_commands) >= 50:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A project can contain at most 50 commands")
    command = ServerCommand(
        project_id=project_id,
        name=payload.name.strip(),
        description=payload.description.strip(),
        command_text=payload.command_text,
        timeout_seconds=payload.timeout_seconds,
        order_index=max((item.order_index for item in active_commands), default=-1) + 1,
    )
    if not command.name:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Command name cannot be blank")
    database.add(command)
    database.commit()
    database.refresh(command)
    project.updated_at = utc_now()
    database.commit()
    return serialize_command(database, command, project.server_id, project.working_directory)


@router.patch("/{project_id}/commands/{command_id}")
def update_command(
    project_id: int,
    command_id: int,
    payload: CommandUpdate,
    current_user: User = Depends(require_feature_access("commands")),
    database: Session = Depends(get_db),
) -> dict:
    command = database.scalar(select(ServerCommand).where(
        ServerCommand.id == command_id,
        ServerCommand.project_id == project_id,
        ServerCommand.is_archived.is_(False),
    ))
    if not command:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command not found")
    project = database.get(ServerCommandProject, project_id)
    if not project or not project_is_accessible(current_user, project, database):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command project not found")
    if project and project.project_type == "MSC":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Edit multi-server steps from the project configuration")
    values = payload.model_dump(exclude_unset=True)
    lock_command_project(database, project_id)
    project_commands = database.scalars(select(ServerCommand).where(
        ServerCommand.project_id == project_id,
        ServerCommand.is_archived.is_(False),
    )).all()
    ensure_templates_are_not_deployed(
        database,
        project_id,
        [values.get("command_text", item.command_text) if item.id == command.id else item.command_text for item in project_commands],
    )
    if any(field in values and values[field] != getattr(command, field) for field in ("command_text", "timeout_seconds")):
        require_operator_on_servers(current_user, project_server_ids(database, project), database)
    if "name" in values:
        values["name"] = values["name"].strip()
        if not values["name"]:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Command name cannot be blank")
    if "description" in values:
        values["description"] = (values["description"] or "").strip()
    for field, value in values.items():
        setattr(command, field, value)
    if project:
        project.updated_at = utc_now()
    database.commit()
    database.refresh(command)
    return serialize_command(database, command, project.server_id, project.working_directory)


@router.delete("/{project_id}/commands/{command_id}")
def archive_command(
    project_id: int,
    command_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, bool]:
    command = database.scalar(select(ServerCommand).where(
        ServerCommand.id == command_id,
        ServerCommand.project_id == project_id,
        ServerCommand.is_archived.is_(False),
    ))
    if not command:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command not found")
    lock_command_project(database, project_id)
    ensure_steps_are_not_deployed(database, project_id, [command.id])
    command.is_archived = True
    project = database.get(ServerCommandProject, project_id)
    if project:
        project.updated_at = utc_now()
    database.commit()
    return {"ok": True}


@router.put("/{project_id}/commands/order")
def reorder_commands(
    project_id: int,
    payload: CommandOrder,
    current_user: User = Depends(require_feature_access("commands")),
    database: Session = Depends(get_db),
) -> dict:
    project = database.get(ServerCommandProject, project_id)
    if not project or project.is_archived:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command project not found")
    if not project_is_accessible(current_user, project, database):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command project not found")
    if len(set(payload.command_ids)) != len(payload.command_ids):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Each command must appear once")
    commands = database.scalars(select(ServerCommand).where(
        ServerCommand.project_id == project_id,
        ServerCommand.is_archived.is_(False),
    )).all()
    if set(payload.command_ids) != {command.id for command in commands}:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Order must include every active command exactly once")
    if payload.command_ids != [command.id for command in sorted(commands, key=lambda item: item.order_index)]:
        require_operator_on_servers(current_user, project_server_ids(database, project), database)
    by_id = {command.id: command for command in commands}
    for index, command_id in enumerate(payload.command_ids):
        by_id[command_id].order_index = index
    project.updated_at = utc_now()
    database.commit()
    return {"ok": True}
