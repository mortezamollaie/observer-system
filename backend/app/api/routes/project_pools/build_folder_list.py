"""Paginated, searchable list of project build folders."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import get_authenticated_user, get_db
from app.api.routes.project_pools.common import serialize_build_folder_list_item
from app.db.models.project_pools import ProjectPoolBuildFolder, ProjectPoolDomain, ProjectPoolRepository
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.project_pools.build_folders import BuildFolderPageResponse

router = APIRouter(prefix="/api/v1/project-pools/projects", tags=["project-pools"])


@router.get("/build-folders/page", response_model=BuildFolderPageResponse)
def list_build_folders(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=50),
    search: str = Query(default="", max_length=200),
    current_user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
) -> BuildFolderPageResponse:
    assigned_domain = (
        select(ProjectPoolDomain.domain)
        .where(ProjectPoolDomain.project_build_folder_id == ProjectPoolBuildFolder.id)
        .order_by(ProjectPoolDomain.nginx_updated_at.desc().nullslast(), ProjectPoolDomain.id.desc())
        .limit(1)
        .correlate(ProjectPoolBuildFolder)
        .scalar_subquery()
    )
    statement = (
        select(
            ProjectPoolBuildFolder,
            User.full_name,
            User.email,
            MonitoredServer.name,
            MonitoredServer.address,
            ProjectPoolRepository.title,
            ProjectPoolRepository.url,
            assigned_domain,
        )
        .outerjoin(User, User.id == ProjectPoolBuildFolder.created_by_user_id)
        .join(MonitoredServer, MonitoredServer.id == ProjectPoolBuildFolder.server_id)
        .join(ProjectPoolRepository, ProjectPoolRepository.id == ProjectPoolBuildFolder.repository_id)
    )
    count_statement = (
        select(func.count(ProjectPoolBuildFolder.id))
        .select_from(ProjectPoolBuildFolder)
        .outerjoin(User, User.id == ProjectPoolBuildFolder.created_by_user_id)
        .join(MonitoredServer, MonitoredServer.id == ProjectPoolBuildFolder.server_id)
        .join(ProjectPoolRepository, ProjectPoolRepository.id == ProjectPoolBuildFolder.repository_id)
    )
    if not current_user.is_admin:
        owner_filter = ProjectPoolBuildFolder.created_by_user_id == current_user.id
        statement = statement.where(owner_filter)
        count_statement = count_statement.where(owner_filter)

    query = search.strip()
    if query:
        pattern = f"%{query}%"
        conditions = [
            ProjectPoolBuildFolder.project_name.ilike(pattern),
            ProjectPoolBuildFolder.folder_path.ilike(pattern),
            ProjectPoolRepository.title.ilike(pattern),
            MonitoredServer.name.ilike(pattern),
            MonitoredServer.address.ilike(pattern),
            User.full_name.ilike(pattern),
            User.email.ilike(pattern),
            assigned_domain.ilike(pattern),
        ]
        # Matching on the stored URL would let users probe for embedded tokens.
        if current_user.is_admin:
            conditions.append(ProjectPoolRepository.url.ilike(pattern))
        matching = or_(*conditions)
        statement = statement.where(matching)
        count_statement = count_statement.where(matching)

    total = database.scalar(count_statement) or 0
    rows = database.execute(
        statement.order_by(ProjectPoolBuildFolder.created_at.desc(), ProjectPoolBuildFolder.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return BuildFolderPageResponse(
        items=[serialize_build_folder_list_item(row) for row in rows],
        total=total,
        page=page,
        page_size=page_size,
    )
