"""Repositories available through connected GitHub installations."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.db.models.github import (
    GitHubInstallation,
    GitHubPullRequest,
    GitHubRepository,
    GitHubRepositoryExclusion,
)
from app.db.models.users import User
from app.schemas.git import GitRepositoryResponse

router = APIRouter(prefix="/api/v1/git", tags=["git"])


@router.get("/repositories", response_model=list[GitRepositoryResponse])
def list_repositories(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> list[GitRepositoryResponse]:
    rows = database.execute(
        select(GitHubRepository, GitHubInstallation)
        .join(GitHubInstallation, GitHubRepository.installation_record_id == GitHubInstallation.id)
        .where(GitHubInstallation.suspended_at.is_(None))
        .order_by(GitHubRepository.full_name.asc(), GitHubInstallation.account_login.asc())
    ).all()
    return [
        GitRepositoryResponse(
            id=repository.id,
            repository_id=repository.repository_id,
            installation_id=installation.installation_id,
            account_login=installation.account_login,
            name=repository.name,
            full_name=repository.full_name,
            owner_login=repository.owner_login,
            private=repository.private,
            html_url=repository.html_url,
            default_branch=repository.default_branch,
            description=repository.description,
            pushed_at=repository.pushed_at,
        )
        for repository, installation in rows
    ]


@router.delete("/repositories/{repository_record_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_repository(
    repository_record_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> None:
    repository = database.scalar(
        select(GitHubRepository)
        .join(GitHubInstallation, GitHubRepository.installation_record_id == GitHubInstallation.id)
        .where(
            GitHubRepository.id == repository_record_id,
            GitHubInstallation.suspended_at.is_(None),
        )
        .with_for_update()
    )
    if repository is None:
        raise HTTPException(status_code=404, detail="Repository was not found")

    exclusion = database.scalar(
        select(GitHubRepositoryExclusion).where(
            GitHubRepositoryExclusion.installation_record_id == repository.installation_record_id,
            GitHubRepositoryExclusion.repository_id == repository.repository_id,
        )
    )
    if exclusion is None:
        database.add(GitHubRepositoryExclusion(
            installation_record_id=repository.installation_record_id,
            repository_id=repository.repository_id,
        ))
    database.execute(
        delete(GitHubPullRequest).where(
            GitHubPullRequest.repository_record_id == repository.id
        )
    )
    database.delete(repository)
    database.commit()
