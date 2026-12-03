"""Project pool project catalog (admin-only CRUD)."""

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.api.deps import get_db, require_admin
from app.db.models.project_pools import ProjectPoolEnvironment, ProjectPoolProject, ProjectPoolRepository
from app.db.models.users import User
from app.schemas.project_pools.projects import ProjectPageResponse, ProjectPayload, ProjectPoolProjectResponse

router = APIRouter(prefix="/api/v1/project-pools/projects", tags=["project-pools"])


def serialize_project(project: ProjectPoolProject) -> ProjectPoolProjectResponse:
    return ProjectPoolProjectResponse(
        id=project.id,
        title=project.title,
        repository_id=project.repository_id,
        repository_title=project.repository.title,
        repository_url=project.repository.url,
        created_at=project.created_at,
    )


@router.get("/page", response_model=ProjectPageResponse)
def list_projects(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=50),
    search: str = Query(default="", max_length=200),
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> ProjectPageResponse:
    statement = select(ProjectPoolProject).options(joinedload(ProjectPoolProject.repository))
    count_statement = select(func.count(ProjectPoolProject.id)).join(ProjectPoolRepository)
    query = search.strip()
    if query:
        pattern = f"%{query}%"
        matching = or_(
            ProjectPoolProject.title.ilike(pattern),
            ProjectPoolRepository.title.ilike(pattern),
            ProjectPoolRepository.url.ilike(pattern),
        )
        statement = statement.join(ProjectPoolRepository).where(matching)
        count_statement = count_statement.where(matching)

    total = database.scalar(count_statement) or 0
    projects = database.scalars(
        statement.order_by(ProjectPoolProject.created_at.desc(), ProjectPoolProject.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return ProjectPageResponse(
        items=[serialize_project(project) for project in projects],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=ProjectPoolProjectResponse, status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectPayload,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> ProjectPoolProjectResponse:
    repository = database.get(ProjectPoolRepository, payload.repository_id)
    if repository is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Repository not found.")
    project = ProjectPoolProject(title=payload.title, repository=repository)
    database.add(project)
    database.commit()
    database.refresh(project)
    return serialize_project(project)


@router.put("/{project_id}", response_model=ProjectPoolProjectResponse)
def update_project(
    project_id: int,
    payload: ProjectPayload,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> ProjectPoolProjectResponse:
    project = database.scalar(
        select(ProjectPoolProject)
        .options(joinedload(ProjectPoolProject.repository))
        .where(ProjectPoolProject.id == project_id)
    )
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")
    has_environments = database.scalar(select(ProjectPoolEnvironment.id).where(
        ProjectPoolEnvironment.project_id == project_id
    ).limit(1))
    if has_environments:
        raise HTTPException(status_code=409, detail="This project has environment history. Keep it to preserve audit and cleanup records.")
    repository = database.get(ProjectPoolRepository, payload.repository_id)
    if repository is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Repository not found.")
    project.title = payload.title
    project.repository = repository
    database.commit()
    database.refresh(project)
    return serialize_project(project)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
def delete_project(
    project_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> Response:
    project = database.get(ProjectPoolProject, project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")
    has_environments = database.scalar(select(ProjectPoolEnvironment.id).where(
        ProjectPoolEnvironment.project_id == project_id
    ).limit(1))
    if has_environments:
        raise HTTPException(status_code=409, detail="This project has environment history. Keep it to preserve audit and cleanup records.")
    database.delete(project)
    database.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
