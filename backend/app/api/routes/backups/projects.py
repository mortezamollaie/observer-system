"""Projects whose backups are tracked, and their freshness and retention settings."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db, require_admin
from app.db.models.backups import Project
from app.db.models.users import User
from app.schemas.backup_projects import BackupProjectResponse, ProjectCreate, ProjectSettingsUpdate

router = APIRouter(prefix="/api/v1/projects", tags=["projects"])


def serialize_project(project: Project) -> BackupProjectResponse:
    return BackupProjectResponse(
        id=project.id,
        title=project.title,
        address=project.address,
        description=project.description,
        storage_bucket_id=project.storage_bucket_id,
        max_backup_age_hours=project.max_backup_age_hours,
        retention_days=project.retention_days,
        created_at=project.created_at,
    )


@router.get("", response_model=list[BackupProjectResponse])
def list_projects(
    _: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> list[BackupProjectResponse]:
    return [serialize_project(project) for project in database.scalars(select(Project).order_by(Project.created_at.desc())).all()]


@router.post("", response_model=BackupProjectResponse, status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectCreate,
    _: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> BackupProjectResponse:
    project = Project(
        title=payload.title.strip(),
        address=payload.address.strip(),
        description=payload.description.strip(),
        max_backup_age_hours=payload.max_backup_age_hours,
        retention_days=payload.retention_days,
    )
    database.add(project)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A project with this title already exists") from None
    database.refresh(project)
    return serialize_project(project)


@router.patch("/{project_id}/settings", response_model=BackupProjectResponse)
def update_project_settings(
    project_id: int,
    payload: ProjectSettingsUpdate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> BackupProjectResponse:
    project = database.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    project.max_backup_age_hours = payload.max_backup_age_hours
    project.retention_days = payload.retention_days
    database.commit()
    database.refresh(project)
    return serialize_project(project)
