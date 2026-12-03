"""Queuing a command run for a project or a single step."""

import json

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.crypto import encrypt_credential
from app.db.models.commands import ServerCommand, ServerCommandProject, ServerCommandRun
from app.db.session import SessionLocal
from app.services.commands.run_state import serialize_command_run
from app.services.commands.run_targets import command_server_data
from app.services.commands.templates import project_variable_names, validate_command_variables


def start_server_command_project(
    project_id: int,
    actor_user_id: int | None,
    command_id: int | None = None,
    *,
    allow_queue: bool = False,
    allow_variables: bool = False,
    variables: dict[str, str] | None = None,
    database: Session | None = None,
) -> dict:
    """Persist a queued run for the independent command worker to claim.

    Webhook deliveries pass their request session so the delivery's idempotency
    record and the queued command run can be committed atomically.
    """
    owns_database = database is None
    if database is None:
        database = SessionLocal()
    try:
        # Serialize starts per project across API processes, then reject duplicates.
        database.execute(
            text("SELECT pg_advisory_xact_lock(CAST(:project_id AS BIGINT))"),
            {"project_id": project_id},
        )
        project = database.get(ServerCommandProject, project_id)
        if not project or project.is_archived:
            raise LookupError("Command project not found")
        if not allow_queue:
            active_run = database.scalar(
                select(ServerCommandRun.id)
                .where(
                    ServerCommandRun.project_id == project_id,
                    ServerCommandRun.status.in_(["queued", "running", "stopping"]),
                )
                .limit(1)
            )
            if active_run is not None:
                raise RuntimeError("A command project is already queued or running")

        all_commands = database.scalars(select(ServerCommand).where(
            ServerCommand.project_id == project_id,
            ServerCommand.is_archived.is_(False),
        ).order_by(ServerCommand.order_index, ServerCommand.id)).all()
        if not all_commands:
            raise LookupError("Add at least one command before running this project")
        all_variable_names = project_variable_names([command.command_text for command in all_commands])
        if all_variable_names and not allow_variables:
            raise ValueError("This command project has variables and can only be run manually")

        selected_commands = all_commands
        if command_id is not None:
            selected_commands = [command for command in all_commands if command.id == command_id]
        if command_id is not None and not selected_commands:
            raise LookupError("Command not found in this project")
        command_texts = [command.command_text for command in selected_commands]
        supplied_variables = variables or {}
        selected_variable_names = validate_command_variables(command_texts, supplied_variables)
        encrypted_variables = (
            encrypt_credential(json.dumps(supplied_variables, ensure_ascii=False, separators=(",", ":")))
            if selected_variable_names else ""
        )

        command_data = []
        target_servers = {}
        for command in selected_commands:
            server_id = command.server_id or project.server_id
            server_data = target_servers.get(server_id)
            if server_data is None:
                server_data = command_server_data(database, server_id)
                target_servers[server_id] = server_data
            command_data.append({
                "id": command.id,
                "command_id": command.id,
                "name": command.name,
                "description": command.description,
                "command_text": command.command_text,
                "timeout_seconds": command.timeout_seconds,
                "server_id": server_id,
                "server_name": server_data["name"],
                "server_address": server_data["address"],
                "working_directory": command.working_directory or project.working_directory,
                "started_at": None,
                "finished_at": None,
                "exit_code": None,
                "status": "pending",
                "stdout": "",
                "stderr": "",
                "truncated": False,
                "error_message": "",
            })
        primary_server = target_servers.get(project.server_id) or next(iter(target_servers.values()))
        is_multi = project.project_type == "MSC"
        run = ServerCommandRun(
            project_id=project_id,
            project_type=project.project_type or "SSC",
            server_name="Multiple servers" if is_multi else primary_server["name"],
            server_address="" if is_multi else primary_server["address"],
            working_directory="Per step" if is_multi else project.working_directory,
            triggered_by_user_id=actor_user_id,
            scope="command" if command_id is not None else "project",
            status="queued",
            command_results=command_data,
            variables_encrypted=encrypted_variables,
        )
        database.add(run)
        if owns_database:
            database.commit()
            database.refresh(run)
        else:
            database.flush()
        return serialize_command_run(run)
    except Exception:
        if owns_database:
            database.rollback()
        raise
    finally:
        if owns_database:
            database.close()
