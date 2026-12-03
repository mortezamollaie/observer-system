"""Project pool repositories: CRUD and selection options."""

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import get_authenticated_user, get_db, require_admin
from app.db.models.project_pools import ProjectPoolProject, ProjectPoolRepository
from app.db.models.users import User
from app.schemas.project_pools.repositories import (
    RepositoryOptionResponse,
    RepositoryPageResponse,
    RepositoryPayload,
    RepositoryResponse,
)
from app.services.project_pools.repository_urls import public_repository_url

router = APIRouter(prefix="/api/v1/project-pools/repositories", tags=["project-pools"])


def serialize_repository(repository: ProjectPoolRepository) -> RepositoryResponse:
    return RepositoryResponse(
        id=repository.id,
        title=repository.title,
        url=repository.url,
        created_at=repository.created_at,
    )


@router.get("/page", response_model=RepositoryPageResponse)
def list_repositories(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=50),
    search: str = Query(default="", max_length=200),
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> RepositoryPageResponse:
    statement = select(ProjectPoolRepository)
    count_statement = select(func.count(ProjectPoolRepository.id))
    query = search.strip()
    if query:
        pattern = f"%{query}%"
        matching = or_(ProjectPoolRepository.title.ilike(pattern), ProjectPoolRepository.url.ilike(pattern))
        statement = statement.where(matching)
        count_statement = count_statement.where(matching)

    total = database.scalar(count_statement) or 0
    repositories = database.scalars(
        statement.order_by(ProjectPoolRepository.created_at.desc(), ProjectPoolRepository.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return RepositoryPageResponse(
        items=[serialize_repository(repository) for repository in repositories],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/options", response_model=list[RepositoryOptionResponse])
def list_repository_options(
    _: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> list[RepositoryOptionResponse]:
    repositories = database.scalars(
        select(ProjectPoolRepository).order_by(ProjectPoolRepository.title, ProjectPoolRepository.id)
    ).all()
    return [RepositoryOptionResponse(id=item.id, title=item.title, url=public_repository_url(item.url)) for item in repositories]


@router.post("", response_model=RepositoryResponse, status_code=status.HTTP_201_CREATED)
def create_repository(
    payload: RepositoryPayload,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> RepositoryResponse:
    repository = ProjectPoolRepository(title=payload.title, url=str(payload.url))
    database.add(repository)
    database.commit()
    database.refresh(repository)
    return serialize_repository(repository)


@router.put("/{repository_id}", response_model=RepositoryResponse)
def update_repository(
    repository_id: int,
    payload: RepositoryPayload,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> RepositoryResponse:
    repository = database.get(ProjectPoolRepository, repository_id)
    if repository is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Repository not found.")
    repository.title = payload.title
    repository.url = str(payload.url)
    database.commit()
    database.refresh(repository)
    return serialize_repository(repository)


@router.delete("/{repository_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
def delete_repository(
    repository_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> Response:
    repository = database.get(ProjectPoolRepository, repository_id)
    if repository is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Repository not found.")
    project_count = database.scalar(
        select(func.count(ProjectPoolProject.id)).where(ProjectPoolProject.repository_id == repository_id)
    ) or 0
    if project_count:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This repository is linked to one or more projects. Remove those projects before deleting the repository.",
        )
    database.delete(repository)
    database.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
