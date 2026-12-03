"""Repository access checks, branch pulls, build state, port scans and file browsing for a build folder."""


from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.api.deps import get_authenticated_user, get_db
from app.api.routes.project_pools.common import (
    accessible_build_folder_query,
    require_project_idle,
    require_project_mutable,
)
from app.core.clock import utc_now
from app.db.models.project_pools import ProjectPoolRepository
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.project_pools.build_folders import (
    BranchPullPayload,
    BranchPullResponse,
    BuildStateResponse,
    ProjectFilesResponse,
    ProjectPortsScanResponse,
    RepositoryAccessCheckResponse,
)
from app.services.access.servers import require_server_access
from app.services.project_pools.build_folders import list_remote_project_directory
from app.services.project_pools.dotenv import list_remote_env_templates, read_remote_dotenv
from app.services.project_pools.git_source import (
    GitPullError,
    check_remote_repository_access,
    pull_remote_repository_branch,
)
from app.services.project_pools.project_runtime import detect_remote_project_ports

router = APIRouter(prefix="/api/v1/project-pools/projects", tags=["project-pools"])


@router.post("/build-folders/{public_id}/check-repository-access", response_model=RepositoryAccessCheckResponse)
def check_build_folder_repository_access(
    public_id: str,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> RepositoryAccessCheckResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user))
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    if folder.status != "waiting" or folder.build_started_at is not None:
        raise HTTPException(status_code=409, detail="This project is not waiting for its repository access check.")
    server = database.scalar(
        select(MonitoredServer)
        .options(joinedload(MonitoredServer.server_group))
        .where(MonitoredServer.id == folder.server_id)
    )
    repository = database.get(ProjectPoolRepository, folder.repository_id)
    if server is None or repository is None:
        raise HTTPException(status_code=404, detail="The selected server or repository is no longer available.")
    require_server_access(current_user, server, "operator", database)
    try:
        check_remote_repository_access(server, folder, repository.url)
    except Exception as error:
        message = str(error) if isinstance(error, RuntimeError) else "Could not connect to the selected server to check repository access."
        raise HTTPException(status_code=502, detail=message[-500:]) from error
    folder.repository_access_checked_at = utc_now()
    database.commit()
    return RepositoryAccessCheckResponse(
        status="success",
        repository_title=repository.title,
        message=f"The selected server can access {repository.title} from the project folder.",
    )


@router.post("/build-folders/{public_id}/pull", response_model=BranchPullResponse)
def pull_project_repository_branch(
    public_id: str,
    payload: BranchPullPayload,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> BranchPullResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user).with_for_update())
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    require_project_mutable(folder)
    require_project_idle(folder)
    if folder.repository_access_checked_at is None:
        raise HTTPException(status_code=409, detail="Check repository access before pulling a branch.")
    server = database.scalar(select(MonitoredServer).options(joinedload(MonitoredServer.server_group)).where(
        MonitoredServer.id == folder.server_id
    ))
    repository = database.get(ProjectPoolRepository, folder.repository_id)
    if server is None or repository is None:
        raise HTTPException(status_code=404, detail="The selected server or repository is no longer available.")
    require_server_access(current_user, server, "operator", database)
    folder.pull_status = "running"
    folder.pull_log = f"Pull started for branch {payload.branch}.\nWaiting for Git on the selected server."
    folder.pull_attempted_at = utc_now()
    database.commit()
    try:
        commit_sha, pull_log = pull_remote_repository_branch(server, folder, repository.url, payload.branch, preserve_dotenv=bool(folder.pulled_at))
    except Exception as error:
        if isinstance(error, GitPullError):
            message = str(error)
            pull_log = error.log
        else:
            message = "Could not pull the selected branch from the repository."
            pull_log = str(error)
        folder.pull_status = "failed"
        folder.pull_log = pull_log[-20000:]
        database.commit()
        return JSONResponse(
            status_code=502,
            content={"detail": message, "pull_status": "failed", "pull_log": folder.pull_log},
        )
    folder.branch_name = payload.branch
    folder.commit_sha = commit_sha
    folder.pulled_at = utc_now()
    folder.pull_status = "success"
    folder.pull_log = pull_log[-20000:]
    database.commit()
    env_state_error = ""
    env_revision = None
    try:
        env_templates = list_remote_env_templates(server, folder)
        env_revision = read_remote_dotenv(server, folder, allow_missing=True).revision
    except Exception as error:
        env_templates = []
        env_state_error = str(error) if isinstance(error, RuntimeError) else "The branch was pulled, but its root files could not be inspected."
    return BranchPullResponse(
        branch=payload.branch,
        commit_sha=commit_sha,
        env_templates=env_templates,
        pull_log=folder.pull_log,
        env_state_error=env_state_error[-500:],
        env_revision=env_revision,
    )


@router.get("/build-folders/{public_id}/build-state", response_model=BuildStateResponse)
def get_project_build_state(
    public_id: str,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> BuildStateResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user))
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    templates: list[str] = []
    content = ""
    env_revision = None
    env_state_error = ""
    if folder.pulled_at:
        server = database.scalar(select(MonitoredServer).options(joinedload(MonitoredServer.server_group)).where(
            MonitoredServer.id == folder.server_id
        ))
        if server is None:
            raise HTTPException(status_code=404, detail="The selected server is no longer available.")
        require_server_access(current_user, server, "operator", database)
        try:
            templates = list_remote_env_templates(server, folder)
        except Exception:
            templates = []
        try:
            content, env_revision = read_remote_dotenv(server, folder, allow_missing=True)
        except Exception as error:
            env_state_error = str(error) if isinstance(error, RuntimeError) else "Could not restore environment files from the selected server."
    return BuildStateResponse(
        folder_path=folder.folder_path,
        branch_name=folder.branch_name,
        commit_sha=folder.commit_sha,
        pulled_at=folder.pulled_at,
        env_source_file=folder.env_source_file,
        env_confirmed_at=folder.env_confirmed_at,
        env_templates=templates,
        env_content=content,
        env_revision=env_revision if not env_state_error else None,
        env_state_error=env_state_error[-500:],
        pull_status=folder.pull_status,
        pull_log=folder.pull_log,
        pull_attempted_at=folder.pull_attempted_at,
        detected_ports=folder.detected_ports or [],
        ports_checked_at=folder.ports_checked_at,
        port_scan_warning=folder.port_scan_warning,
        commands_text=folder.commands_text,
        command_steps=folder.command_steps or [],
        commands_last_status=folder.commands_last_status,
        commands_last_operation=folder.commands_last_operation,
        commands_last_exit_code=folder.commands_last_exit_code,
        commands_last_output=folder.commands_last_output,
        commands_last_run_at=folder.commands_last_run_at,
    )


@router.post("/build-folders/{public_id}/ports/scan", response_model=ProjectPortsScanResponse)
def scan_project_build_ports(
    public_id: str,
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> ProjectPortsScanResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user).with_for_update())
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    if not folder.pulled_at:
        raise HTTPException(status_code=409, detail="Pull a repository branch before inspecting project ports.")
    require_project_mutable(folder)
    server = database.scalar(select(MonitoredServer).options(joinedload(MonitoredServer.server_group)).where(
        MonitoredServer.id == folder.server_id
    ))
    if server is None:
        raise HTTPException(status_code=404, detail="The selected server is no longer available.")
    require_server_access(current_user, server, "operator", database)
    try:
        detected_ports, warning = detect_remote_project_ports(server, folder)
    except Exception as error:
        message = str(error) if isinstance(error, RuntimeError) else "Could not inspect listening ports on the selected server."
        raise HTTPException(status_code=502, detail=message[-500:]) from error
    folder.detected_ports = detected_ports
    folder.ports_checked_at = utc_now()
    folder.port_scan_warning = warning
    database.commit()
    return ProjectPortsScanResponse(
        detected_ports=detected_ports,
        ports_checked_at=folder.ports_checked_at,
        port_scan_warning=warning,
    )


@router.get("/build-folders/{public_id}/files", response_model=ProjectFilesResponse)
def browse_project_build_folder(
    public_id: str,
    path: str = Query(default="", max_length=2000),
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> ProjectFilesResponse:
    folder = database.scalar(accessible_build_folder_query(public_id, current_user))
    if folder is None:
        raise HTTPException(status_code=404, detail="The project build folder was not found.")
    if not folder.pulled_at:
        raise HTTPException(status_code=409, detail="Pull a repository branch before browsing project files.")
    server = database.scalar(select(MonitoredServer).options(joinedload(MonitoredServer.server_group)).where(
        MonitoredServer.id == folder.server_id
    ))
    if server is None:
        raise HTTPException(status_code=404, detail="The selected server is no longer available.")
    require_server_access(current_user, server, "operator", database)
    try:
        relative_path, entries, truncated = list_remote_project_directory(server, folder, path)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    except Exception as error:
        message = str(error) if isinstance(error, RuntimeError) else "Could not read this directory from the selected server."
        raise HTTPException(status_code=502, detail=message[-500:]) from error
    return ProjectFilesResponse(path=relative_path, entries=entries, truncated=truncated)
