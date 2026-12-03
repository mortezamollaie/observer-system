"""Helpers shared by the project build-folder routes: access queries, busy checks, progress and serialization."""

from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import select

from app.db.models.project_pools import ProjectPoolBuildFolder
from app.db.models.users import User
from app.schemas.project_pools.build_folders import BuildFolderListItemResponse, BuildFolderResponse
from app.schemas.project_pools.commands import ProjectCommandStepsPayload
from app.services.project_pools.repository_urls import public_repository_url


def serialize_build_folder(folder: ProjectPoolBuildFolder) -> BuildFolderResponse:
    return BuildFolderResponse(
        public_id=folder.public_id,
        server_id=folder.server_id,
        repository_id=folder.repository_id,
        project_name=folder.project_name,
        folder_path=folder.folder_path,
        status=folder.status,
        created_at=folder.created_at,
    )


def _build_folder_progress(folder: ProjectPoolBuildFolder) -> tuple[int, str]:
    if folder.container_started_at:
        return 2, "Container detected"
    if folder.build_started_at:
        return 2, "Build started"
    if folder.env_confirmed_at:
        return 2, "Environment saved"
    if folder.pulled_at:
        return 2, f"Branch pulled: {folder.branch_name or 'branch'}"
    if folder.repository_access_checked_at:
        return 2, "Repository access confirmed"
    if folder.status == "create_failed":
        return 1, "Folder creation failed"
    return 1, "Project folder created"


def serialize_build_folder_list_item(row) -> BuildFolderListItemResponse:
    folder, owner_name, owner_email, server_name, server_address, repository_title, repository_url, assigned_domain = row
    current_step, progress_label = _build_folder_progress(folder)
    return BuildFolderListItemResponse(
        **serialize_build_folder(folder).model_dump(),
        repository_title=repository_title,
        repository_url=public_repository_url(repository_url),
        server_name=server_name,
        server_address=server_address,
        assigned_domain=assigned_domain,
        owner_user_id=folder.created_by_user_id,
        owner_name=owner_name or "Unknown user",
        owner_email=owner_email or "",
        current_step=current_step,
        progress_label=progress_label,
        folder_deleted=folder.cleaned_at is not None or folder.status == "cleaned",
        cleaned_at=folder.cleaned_at,
        can_continue=folder.status == "waiting" and folder.build_started_at is None,
        can_manage=bool(folder.pulled_at and folder.cleaned_at is None and folder.status in {"waiting", "retained"}),
    )


def accessible_build_folder_query(public_id: str, current_user: User):
    statement = select(ProjectPoolBuildFolder).where(ProjectPoolBuildFolder.public_id == public_id)
    if not current_user.is_admin:
        statement = statement.where(ProjectPoolBuildFolder.created_by_user_id == current_user.id)
    return statement


def require_project_mutable(folder):
    if folder.cleaned_at is not None or folder.status not in {"waiting", "retained"}:
        raise HTTPException(status_code=409, detail="This project folder is no longer available for changes.")


def require_project_idle(folder):
    if getattr(folder, "commands_last_status", "") in {"queued", "running"} or getattr(folder, "pull_status", "") == "running":
        raise HTTPException(status_code=409, detail="A project operation is already in progress. Wait for it to finish.")


def project_command_step_data(payload: ProjectCommandStepsPayload) -> list[dict[str, str | int]]:
    return [
        {
            "id": step.id or uuid4().hex,
            "name": step.name,
            "command_text": step.command_text,
            "timeout_seconds": step.timeout_seconds,
        }
        for step in payload.steps
    ]


def legacy_project_command_step(commands: str) -> list[dict[str, str | int]]:
    if not commands.strip():
        return []
    return [{
        "id": f"legacy-{uuid4().hex}",
        "name": "Saved commands",
        "command_text": commands,
        "timeout_seconds": 1200,
    }]
