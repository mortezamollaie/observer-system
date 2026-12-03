"""Choosing an .env template and saving a project's .env file."""

import hashlib

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.api.deps import get_authenticated_user, get_db
from app.api.routes.project_pools.common import (
    accessible_build_folder_query,
    require_project_idle,
    require_project_mutable,
)
from app.core.clock import utc_now
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.project_pools.build_folders import (
    BuildStateResponse,
    EnvFilePayload,
    EnvTemplatePayload,
    EnvTemplateResponse,
)
from app.services.access.servers import require_server_access
from app.services.project_pools.dotenv import (
    EnvRevisionConflict,
    copy_remote_env_template_to_dotenv,
    list_remote_env_templates,
    write_remote_dotenv,
)

router = APIRouter(prefix="/api/v1/project-pools/projects", tags=["project-pools"])


@router.post("/build-folders/{public_id}/env-template", response_model=EnvTemplateResponse)
def select_project_env_template(
    public_id: str,
    payload: EnvTemplatePayload,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> EnvTemplateResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user).with_for_update())
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    require_project_mutable(folder)
    require_project_idle(folder)
    if not folder.pulled_at or folder.repository_access_checked_at is None:
        raise HTTPException(status_code=409, detail="Pull a branch before selecting an environment template.")
    server = database.scalar(select(MonitoredServer).options(joinedload(MonitoredServer.server_group)).where(
        MonitoredServer.id == folder.server_id
    ))
    if server is None:
        raise HTTPException(status_code=404, detail="The selected server is no longer available.")
    require_server_access(current_user, server, "operator", database)
    try:
        candidates = list_remote_env_templates(server, folder)
        if payload.filename not in candidates:
            raise HTTPException(status_code=404, detail="The selected environment template was not found in the repository root.")
        env_file = copy_remote_env_template_to_dotenv(server, folder, payload.filename)
    except HTTPException:
        raise
    except Exception as error:
        message = str(error) if isinstance(error, RuntimeError) else "Could not copy the environment template on the selected server."
        raise HTTPException(status_code=502, detail=message[-500:]) from error
    folder.env_source_file = payload.filename
    folder.env_confirmed_at = None
    database.commit()
    return EnvTemplateResponse(filename=payload.filename, content=env_file.content, env_revision=env_file.revision)


@router.put("/build-folders/{public_id}/env", response_model=BuildStateResponse)
def confirm_project_env_file(
    public_id: str,
    payload: EnvFilePayload,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> BuildStateResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user).with_for_update())
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    require_project_mutable(folder)
    require_project_idle(folder)
    if not folder.pulled_at:
        raise HTTPException(status_code=409, detail="Pull the project source before editing its environment file.")
    server = database.scalar(select(MonitoredServer).options(joinedload(MonitoredServer.server_group)).where(
        MonitoredServer.id == folder.server_id
    ))
    if server is None:
        raise HTTPException(status_code=404, detail="The selected server is no longer available.")
    require_server_access(current_user, server, "operator", database)
    try:
        write_remote_dotenv(server, folder, payload.content, expected_revision=payload.expected_revision)
    except HTTPException:
        raise
    except EnvRevisionConflict as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except (RuntimeError, ValueError) as error:
        raise HTTPException(status_code=400, detail=str(error)[-500:]) from error
    except Exception as error:
        raise HTTPException(status_code=502, detail="Could not save the .env file on the selected server.") from error
    folder.env_confirmed_at = utc_now()
    folder.env_source_file = payload.source_file or folder.env_source_file or ".env"
    database.commit()
    return BuildStateResponse(
        folder_path=folder.folder_path,
        branch_name=folder.branch_name,
        commit_sha=folder.commit_sha,
        pulled_at=folder.pulled_at,
        env_source_file=folder.env_source_file,
        env_confirmed_at=folder.env_confirmed_at,
        env_templates=[],
        env_content="",
        env_revision=hashlib.sha256(payload.content.encode("utf-8")).hexdigest(),
        pull_status=folder.pull_status,
        pull_log=folder.pull_log,
        pull_attempted_at=folder.pull_attempted_at,
    )
