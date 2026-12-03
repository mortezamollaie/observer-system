"""Helpers shared by the command routes: access checks, locking, deploy-link rules and serialization."""

from fastapi import HTTPException, status
from sqlalchemy import and_, exists, select, text
from sqlalchemy.orm import Session

from app.db.models.commands import ServerCommand, ServerCommandProject, ServerCommandRun
from app.db.models.deployments import AutoDeploymentProject
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.services.access.features import feature_permission_values, has_feature_access
from app.services.access.servers import can_access_server
from app.services.commands.run_state import serialize_command_run
from app.services.commands.templates import project_variable_names


def serialize_command(
    database: Session,
    command: ServerCommand,
    fallback_server_id: int,
    fallback_working_directory: str,
) -> dict:
    server_id = command.server_id or fallback_server_id
    server = database.get(MonitoredServer, server_id)
    return {
        "id": command.id,
        "project_id": command.project_id,
        "name": command.name,
        "description": command.description,
        "command_text": command.command_text,
        "timeout_seconds": command.timeout_seconds,
        "order_index": command.order_index,
        "server_id": server_id,
        "server_name": server.name if server else "Unknown server",
        "server_address": server.address if server else "",
        "working_directory": command.working_directory or fallback_working_directory,
        "created_at": command.created_at,
        "updated_at": command.updated_at,
    }


def serialize_project(database: Session, project: ServerCommandProject) -> dict:
    tag = project.tag
    commands = database.scalars(
        select(ServerCommand)
        .where(
            ServerCommand.project_id == project.id,
            ServerCommand.is_archived.is_(False),
        )
        .order_by(ServerCommand.order_index, ServerCommand.id)
    ).all()
    server_ids = sorted({command.server_id or project.server_id for command in commands}) or [project.server_id]
    servers = [server for server_id in server_ids if (server := database.get(MonitoredServer, server_id))]
    server = database.get(MonitoredServer, project.server_id)
    is_multi = project.project_type == "MSC"
    targets_ready = len(servers) == len(server_ids) and bool(servers) and all(server.is_active and not server.is_archived for server in servers)
    targets_have_keys = len(servers) == len(server_ids) and bool(servers) and all(
        server.ssh_private_key_encrypted
        or (server.server_group and server.server_group.ssh_private_key_encrypted)
        for server in servers
    )
    latest_run = database.scalar(
        select(ServerCommandRun)
        .where(ServerCommandRun.project_id == project.id)
        .order_by(ServerCommandRun.started_at.desc(), ServerCommandRun.id.desc())
        .limit(1)
    )
    return {
        "id": project.id,
        "project_type": project.project_type or "SSC",
        "folder_id": project.folder_id,
        "server_id": project.server_id,
        "server_ids": server_ids,
        "server_count": len(server_ids),
        "server_name": "Multiple servers" if is_multi else server.name if server else "Unknown server",
        "server_address": server.address if server and not is_multi else "",
        "tag_id": tag.id if tag else None,
        "tag_name": tag.name if tag else None,
        "server_active": targets_ready,
        "ssh_key_configured": targets_have_keys,
        "name": project.name,
        "description": project.description,
        "working_directory": "Per step" if is_multi else project.working_directory,
        "is_archived": project.is_archived,
        "created_at": project.created_at,
        "updated_at": project.updated_at,
        "commands": [serialize_command(database, command, project.server_id, project.working_directory) for command in commands],
        "latest_run": serialize_command_run(latest_run) if latest_run else None,
    }


def project_server_ids(database: Session, project: ServerCommandProject) -> list[int]:
    if project.project_type != "MSC":
        return [project.server_id]
    command_server_ids = database.scalars(
        select(ServerCommand.server_id).where(
            ServerCommand.project_id == project.id,
            ServerCommand.is_archived.is_(False),
            ServerCommand.server_id.is_not(None),
        )
    ).all()
    return sorted(set(command_server_ids)) or [project.server_id]


def project_is_accessible(
    user: User,
    project: ServerCommandProject,
    database: Session,
    role: str = "operator",
) -> bool:
    if project.is_archived and not user.is_admin:
        return False
    return has_feature_access(user, "commands", project.id)


def ensure_templates_are_not_deployed(database: Session, project_id: int, command_texts: list[str]) -> None:
    """Keep a project manual-only while any non-archived deployment rule points to it."""
    try:
        variable_names = project_variable_names(command_texts)
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error)) from None
    if not variable_names:
        return
    linked = database.scalar(select(exists().where(
        AutoDeploymentProject.command_project_id == project_id,
        AutoDeploymentProject.is_archived.is_(False),
    )))
    if linked:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Archive the linked Auto deployment rule before adding command variables",
        )


def ensure_steps_are_not_deployed(database: Session, project_id: int, command_ids: list[int]) -> None:
    """Refuse to archive steps that an active Auto deployment rule runs on their own.

    Steps are archived rather than deleted, so the rule's foreign key never stops it,
    and the next webhook would fail quietly with "Command not found".
    """
    if not command_ids:
        return
    rule_name = database.scalar(
        select(AutoDeploymentProject.name).where(
            AutoDeploymentProject.command_project_id == project_id,
            AutoDeploymentProject.command_id.in_(command_ids),
            AutoDeploymentProject.is_archived.is_(False),
        ).limit(1)
    )
    if rule_name:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"The Auto deployment rule \"{rule_name}\" runs this step. Point the rule at another step or archive it first.",
        )


def lock_command_project(database: Session, project_id: int) -> None:
    """Serialize command edits and deployment linking for one project."""
    database.execute(
        text("SELECT pg_advisory_xact_lock(CAST(:project_id AS BIGINT))"),
        {"project_id": project_id},
    )


def project_access_condition(user: User):
    if user.is_admin:
        return None
    values = feature_permission_values(user, "commands")
    if "*" in values:
        return ServerCommandProject.is_archived.is_(False)
    project_ids = [int(value) for value in values if value.isdigit() and int(value) > 0]
    if not project_ids:
        return ServerCommandProject.id == -1
    return and_(
        ServerCommandProject.id.in_(project_ids),
        ServerCommandProject.is_archived.is_(False),
    )


def require_operator_on_servers(user: User, server_ids: list[int | None], database: Session) -> None:
    """Changes to what a project executes need operator access to every target server.

    Webhook-triggered runs have no initiating user, so this edit-time check is what
    keeps an assigned user from running commands on servers outside their groups.
    """
    if user.is_admin:
        return
    for server_id in set(server_ids):
        server = database.get(MonitoredServer, server_id) if server_id is not None else None
        if not server or server.is_archived or not can_access_server(user, server, "operator", database):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Operator access to the target server is required to change what this project runs",
            )


def require_project_role(user: User, project_id: int, database: Session, role: str) -> ServerCommandProject:
    project = database.get(ServerCommandProject, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Command project not found")
    if not project_is_accessible(user, project, database, role):
        raise HTTPException(status_code=404, detail="Command project not found")
    return project
