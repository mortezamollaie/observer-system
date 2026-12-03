"""Helpers shared by the Auto Deploy routes: command selection rules and serialization."""

from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.db.models.commands import ServerCommand, ServerCommandProject, ServerCommandRun
from app.db.models.deployments import AutoDeploymentDelivery, AutoDeploymentProject
from app.services.commands.templates import project_variable_names


def validate_command_selection(
    database: Session,
    command_project_id: int,
    command_id: int | None,
) -> ServerCommandProject:
    database.execute(
        text("SELECT pg_advisory_xact_lock(CAST(:project_id AS BIGINT))"),
        {"project_id": command_project_id},
    )
    project = database.get(ServerCommandProject, command_project_id)
    if not project or project.is_archived:
        raise HTTPException(status_code=404, detail="Command project not found")

    all_commands = database.scalars(select(ServerCommand).where(
        ServerCommand.project_id == project.id,
        ServerCommand.is_archived.is_(False),
    )).all()
    if not all_commands:
        raise HTTPException(status_code=422, detail="The selected command project has no active commands")
    try:
        if project_variable_names([command.command_text for command in all_commands]):
            raise HTTPException(
                status_code=422,
                detail="Command projects with variables can only be run manually and cannot be linked to Auto deployment",
            )
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None

    commands = all_commands
    if command_id is not None:
        commands = [command for command in all_commands if command.id == command_id]
    if command_id is not None and not commands:
        raise HTTPException(status_code=422, detail="Choose an active command from the selected command project")
    if not commands:
        raise HTTPException(status_code=422, detail="The selected command project has no active commands")
    return project


def serialize_delivery(database: Session, delivery: AutoDeploymentDelivery) -> dict:
    run = database.get(ServerCommandRun, delivery.command_run_id) if delivery.command_run_id else None
    return {
        "id": delivery.id,
        "provider_delivery_id": delivery.provider_delivery_id,
        "event_name": delivery.event_name,
        "branch": delivery.branch,
        "commit_sha": delivery.commit_sha,
        "status": run.status if run else delivery.status,
        "error_message": delivery.error_message,
        "command_run_id": delivery.command_run_id,
        "received_at": delivery.received_at,
    }


def serialize_auto_deployment(database: Session, project: AutoDeploymentProject) -> dict:
    command_project = database.get(ServerCommandProject, project.command_project_id)
    command = database.get(ServerCommand, project.command_id) if project.command_id else None
    if command is not None and command.is_archived:
        command = None
    latest_delivery = database.scalar(
        select(AutoDeploymentDelivery)
        .where(AutoDeploymentDelivery.project_id == project.id)
        .order_by(AutoDeploymentDelivery.received_at.desc(), AutoDeploymentDelivery.id.desc())
        .limit(1)
    )
    return {
        "id": project.id,
        "name": project.name,
        "provider": project.provider,
        "repository_url": project.repository_url,
        "branch": project.branch,
        "trigger_event": project.trigger_event,
        "command_project_id": project.command_project_id,
        "command_project_name": command_project.name if command_project else "Unavailable command project",
        "command_id": project.command_id,
        "command_name": command.name if command else ("All commands" if project.command_id is None else "Unavailable command"),
        "webhook_id": project.webhook_id,
        "webhook_path": f"/api/v1/auto-deploy/webhooks/{project.webhook_id}",
        "webhook_secret_configured": bool(project.webhook_secret_encrypted),
        "is_active": project.is_active and not project.is_archived,
        "is_archived": project.is_archived,
        "latest_delivery": serialize_delivery(database, latest_delivery) if latest_delivery else None,
        "created_at": project.created_at,
        "updated_at": project.updated_at,
    }
