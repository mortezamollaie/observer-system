"""A project's saved commands and steps, their runs and redeploys."""

import json

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from app.api.deps import get_authenticated_user, get_db
from app.api.routes.project_pools.common import (
    accessible_build_folder_query,
    legacy_project_command_step,
    project_command_step_data,
    require_project_idle,
    require_project_mutable,
)
from app.core.clock import utc_now
from app.db.models.project_pools import ProjectPoolCommandRun
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.project_pools.commands import (
    ProjectCommandRunHistoryResponse,
    ProjectCommandRunItemResponse,
    ProjectCommandsDraftPayload,
    ProjectCommandsPayload,
    ProjectCommandsResponse,
    ProjectCommandsStateResponse,
    ProjectCommandStepsPayload,
    ProjectDeployPayload,
)
from app.services.access.servers import require_server_access
from app.services.project_pools.dotenv import read_remote_dotenv
from app.services.project_pools.project_runtime import run_remote_project_commands

router = APIRouter(prefix="/api/v1/project-pools/projects", tags=["project-pools"])


@router.get("/build-folders/{public_id}/commands", response_model=ProjectCommandsStateResponse)
def get_project_build_commands(
    public_id: str,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> ProjectCommandsStateResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user))
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    server = database.scalar(select(MonitoredServer).options(joinedload(MonitoredServer.server_group)).where(
        MonitoredServer.id == folder.server_id
    ))
    if server is None:
        raise HTTPException(status_code=404, detail="The selected server is no longer available.")
    require_server_access(current_user, server, "operator", database)
    return ProjectCommandsStateResponse(
        commands_text=folder.commands_text,
        command_steps=folder.command_steps or [],
        last_status=folder.commands_last_status,
        last_operation=folder.commands_last_operation,
        last_exit_code=folder.commands_last_exit_code,
        last_output=folder.commands_last_output,
        last_run_at=folder.commands_last_run_at,
    )


@router.get("/build-folders/{public_id}/commands/history", response_model=ProjectCommandRunHistoryResponse)
def get_project_build_command_history(
    public_id: str,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=50),
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> ProjectCommandRunHistoryResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user))
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    server = database.scalar(select(MonitoredServer).options(joinedload(MonitoredServer.server_group)).where(
        MonitoredServer.id == folder.server_id
    ))
    if server is None:
        raise HTTPException(status_code=404, detail="The selected server is no longer available.")
    require_server_access(current_user, server, "operator", database)
    query = select(ProjectPoolCommandRun).where(ProjectPoolCommandRun.build_folder_id == folder.id)
    total = database.scalar(select(func.count()).select_from(query.subquery())) or 0
    runs = database.scalars(
        query.order_by(ProjectPoolCommandRun.created_at.desc(), ProjectPoolCommandRun.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return ProjectCommandRunHistoryResponse(
        items=[ProjectCommandRunItemResponse.model_validate(run, from_attributes=True) for run in runs],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.put("/build-folders/{public_id}/commands", response_model=ProjectCommandsStateResponse)
def save_project_build_commands(
    public_id: str,
    payload: ProjectCommandsDraftPayload,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> ProjectCommandsStateResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user).with_for_update())
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    require_project_mutable(folder)
    require_project_idle(folder)
    if not folder.pulled_at:
        raise HTTPException(status_code=409, detail="Pull a repository branch before saving project commands.")
    server = database.scalar(select(MonitoredServer).options(joinedload(MonitoredServer.server_group)).where(
        MonitoredServer.id == folder.server_id
    ))
    if server is None:
        raise HTTPException(status_code=404, detail="The selected server is no longer available.")
    require_server_access(current_user, server, "operator", database)
    folder.commands_text = payload.commands
    folder.command_steps = legacy_project_command_step(payload.commands)
    database.commit()
    return ProjectCommandsStateResponse(
        commands_text=folder.commands_text,
        command_steps=folder.command_steps,
        last_status=folder.commands_last_status,
        last_exit_code=folder.commands_last_exit_code,
        last_output=folder.commands_last_output,
        last_run_at=folder.commands_last_run_at,
    )


@router.put("/build-folders/{public_id}/commands/steps", response_model=ProjectCommandsStateResponse)
def save_project_build_command_steps(
    public_id: str,
    payload: ProjectCommandStepsPayload,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> ProjectCommandsStateResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user).with_for_update())
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    require_project_mutable(folder)
    require_project_idle(folder)
    if not folder.pulled_at:
        raise HTTPException(status_code=409, detail="Pull a repository branch before saving project commands.")
    server = database.scalar(select(MonitoredServer).options(joinedload(MonitoredServer.server_group)).where(
        MonitoredServer.id == folder.server_id
    ))
    if server is None:
        raise HTTPException(status_code=404, detail="The selected server is no longer available.")
    require_server_access(current_user, server, "operator", database)
    steps = project_command_step_data(payload)
    folder.command_steps = steps
    folder.commands_text = "\n".join(step["command_text"] for step in steps)
    database.commit()
    return ProjectCommandsStateResponse(
        commands_text=folder.commands_text,
        command_steps=folder.command_steps,
        last_status=folder.commands_last_status,
        last_operation=folder.commands_last_operation,
        last_exit_code=folder.commands_last_exit_code,
        last_output=folder.commands_last_output,
        last_run_at=folder.commands_last_run_at,
    )


@router.post("/build-folders/{public_id}/commands/steps/run", response_model=ProjectCommandsStateResponse, status_code=202)
def run_project_build_command_steps(
    public_id: str,
    payload: ProjectCommandStepsPayload,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> ProjectCommandsStateResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user).with_for_update())
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    require_project_mutable(folder)
    require_project_idle(folder)
    if not folder.pulled_at:
        raise HTTPException(status_code=409, detail="Pull a repository branch before running commands.")
    if not payload.steps:
        raise HTTPException(status_code=422, detail="Add at least one command step before running the sequence.")
    server = database.scalar(select(MonitoredServer).options(joinedload(MonitoredServer.server_group)).where(
        MonitoredServer.id == folder.server_id
    ))
    if server is None:
        raise HTTPException(status_code=404, detail="The selected server is no longer available.")
    require_server_access(current_user, server, "operator", database)
    steps = project_command_step_data(payload)
    run_at = utc_now()
    folder.command_steps = steps
    folder.commands_text = "\n".join(step["command_text"] for step in steps)
    folder.commands_last_status = "queued"
    folder.commands_last_operation = "steps"
    folder.commands_last_exit_code = None
    folder.commands_last_output = "Command sequence is queued. Waiting for the command worker."
    folder.commands_last_run_at = run_at
    database.add(ProjectPoolCommandRun(
        build_folder_id=folder.id,
        created_by_user_id=current_user.id,
        commands=json.dumps(steps, ensure_ascii=False),
        operation="steps",
        status="queued",
        output=folder.commands_last_output,
        created_at=run_at,
    ))
    database.commit()
    return ProjectCommandsStateResponse(
        commands_text=folder.commands_text,
        command_steps=folder.command_steps,
        last_status=folder.commands_last_status,
        last_operation=folder.commands_last_operation,
        last_exit_code=None,
        last_output=folder.commands_last_output,
        last_run_at=folder.commands_last_run_at,
    )


@router.post("/build-folders/{public_id}/commands", response_model=ProjectCommandsResponse)
def run_project_build_commands(
    public_id: str,
    payload: ProjectCommandsPayload,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> ProjectCommandsResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user).with_for_update())
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    require_project_mutable(folder)
    require_project_idle(folder)
    if not folder.pulled_at:
        raise HTTPException(status_code=409, detail="Pull a repository branch before running commands.")
    server = database.scalar(select(MonitoredServer).options(joinedload(MonitoredServer.server_group)).where(
        MonitoredServer.id == folder.server_id
    ))
    if server is None:
        raise HTTPException(status_code=404, detail="The selected server is no longer available.")
    require_server_access(current_user, server, "operator", database)
    run_at = utc_now()
    folder.commands_text = payload.commands
    folder.command_steps = legacy_project_command_step(payload.commands)
    folder.commands_last_status = "running"
    folder.commands_last_operation = "commands"
    folder.commands_last_exit_code = None
    folder.commands_last_output = "Commands are running on the selected server."
    folder.commands_last_run_at = run_at
    command_run = ProjectPoolCommandRun(
        build_folder_id=folder.id,
        created_by_user_id=current_user.id,
        commands=payload.commands,
        status="running",
        output=folder.commands_last_output,
        created_at=run_at,
    )
    database.add(command_run)
    database.commit()
    try:
        exit_code, output = run_remote_project_commands(server, folder, payload.commands)
    except ValueError as error:
        folder.commands_last_status = "failed"
        folder.commands_last_exit_code = 1
        folder.commands_last_output = str(error)[-20000:]
        command_run.status = folder.commands_last_status
        command_run.exit_code = folder.commands_last_exit_code
        command_run.output = folder.commands_last_output
        database.commit()
        raise HTTPException(status_code=422, detail=str(error)) from error
    except Exception as error:
        folder.commands_last_status = "failed"
        folder.commands_last_exit_code = 1
        folder.commands_last_output = "Could not run commands on the selected server."
        command_run.status = folder.commands_last_status
        command_run.exit_code = folder.commands_last_exit_code
        command_run.output = folder.commands_last_output
        database.commit()
        raise HTTPException(status_code=502, detail="Could not run commands on the selected server.") from error
    folder.commands_last_status = "success" if exit_code == 0 else "failed"
    folder.commands_last_exit_code = exit_code
    folder.commands_last_output = output
    command_run.status = folder.commands_last_status
    command_run.exit_code = exit_code
    command_run.output = output
    database.commit()
    return ProjectCommandsResponse(
        status="success" if exit_code == 0 else "failed",
        exit_code=exit_code,
        output=output,
        last_run_at=folder.commands_last_run_at,
        run_id=command_run.id,
    )


@router.post("/build-folders/{public_id}/deploy", response_model=ProjectCommandsStateResponse, status_code=202)
def deploy_existing_project(
    public_id: str,
    payload: ProjectDeployPayload,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
):
    folder = database.scalar(accessible_build_folder_query(public_id, current_user).with_for_update())
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    require_project_mutable(folder)
    require_project_idle(folder)
    if not folder.pulled_at or (payload.action == "update" and not folder.branch_name):
        raise HTTPException(status_code=409, detail="Pull and save a branch before deploying this project.")
    saved_commands = json.dumps(folder.command_steps, ensure_ascii=False) if folder.command_steps else folder.commands_text
    if payload.method == "commands" and not saved_commands.strip():
        raise HTTPException(status_code=409, detail="Save deployment commands before choosing Saved commands.")
    server = database.scalar(select(MonitoredServer).options(joinedload(MonitoredServer.server_group)).where(MonitoredServer.id == folder.server_id))
    if server is None:
        raise HTTPException(status_code=404, detail="The selected server is no longer available.")
    require_server_access(current_user, server, "operator", database)
    if payload.env_revision:
        try:
            current_revision = read_remote_dotenv(server, folder, allow_missing=True).revision
        except Exception as error:
            raise HTTPException(status_code=502, detail="Could not verify the saved .env file before deployment.") from error
        if current_revision != payload.env_revision:
            raise HTTPException(status_code=409, detail="The .env file changed on the server. Reload it before deploying.")
    folder.commands_last_status, folder.commands_last_operation = "queued", payload.action
    folder.commands_last_exit_code = None
    folder.commands_last_output = "Deployment is queued. Waiting for the command worker."
    folder.commands_last_run_at = utc_now()
    database.add(ProjectPoolCommandRun(
        build_folder_id=folder.id, created_by_user_id=current_user.id,
        commands="docker compose up -d --build --force-recreate --wait --wait-timeout 120" if payload.method == "compose" else saved_commands,
        operation=payload.action, deployment_method=payload.method, status="queued",
        output=folder.commands_last_output, created_at=folder.commands_last_run_at,
    ))
    database.commit()
    return ProjectCommandsStateResponse(
        commands_text=folder.commands_text, command_steps=folder.command_steps or [], last_status=folder.commands_last_status,
        last_operation=folder.commands_last_operation, last_exit_code=None,
        last_output=folder.commands_last_output, last_run_at=folder.commands_last_run_at,
    )
