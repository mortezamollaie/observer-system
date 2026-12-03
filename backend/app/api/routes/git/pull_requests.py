"""Pull request lists and detail views with changed files."""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.db.models.github import GitHubInstallation, GitHubPullRequest, GitHubRepository
from app.db.models.users import User
from app.schemas.git import GitPullRequestDetailResponse, GitPullRequestFileResponse, GitPullRequestResponse
from app.services.git.github_app import GitHubAppError, fetch_pull_request_detail

router = APIRouter(prefix="/api/v1/git", tags=["git"])


@router.get("/pull-requests", response_model=list[GitPullRequestResponse])
def list_pull_requests(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> list[GitPullRequestResponse]:
    rows = database.execute(
        select(GitHubPullRequest, GitHubRepository)
        .join(GitHubRepository, GitHubPullRequest.repository_record_id == GitHubRepository.id)
        .join(GitHubInstallation, GitHubRepository.installation_record_id == GitHubInstallation.id)
        .where(GitHubInstallation.suspended_at.is_(None))
        .order_by(GitHubPullRequest.last_event_at.desc())
        .limit(200)
    ).all()
    return [
        GitPullRequestResponse(
            id=pull_request.id,
            repository=repository.full_name,
            repository_url=repository.html_url,
            number=pull_request.number,
            title=pull_request.title,
            state=pull_request.state,
            draft=pull_request.draft,
            author_login=pull_request.author_login,
            head_sha=pull_request.head_sha,
            head_ref=pull_request.head_ref,
            base_ref=pull_request.base_ref,
            html_url=pull_request.html_url,
            last_action=pull_request.last_action,
            updated_at=pull_request.updated_at,
            last_event_at=pull_request.last_event_at,
        )
        for pull_request, repository in rows
    ]


@router.get("/pull-requests/{pull_request_record_id}", response_model=GitPullRequestDetailResponse)
async def get_pull_request_detail(
    pull_request_record_id: int,
    page: int = Query(default=1, ge=1, le=60),
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> GitPullRequestDetailResponse:
    row = database.execute(
        select(GitHubPullRequest, GitHubRepository, GitHubInstallation)
        .join(GitHubRepository, GitHubPullRequest.repository_record_id == GitHubRepository.id)
        .join(GitHubInstallation, GitHubRepository.installation_record_id == GitHubInstallation.id)
        .where(
            GitHubPullRequest.id == pull_request_record_id,
            GitHubInstallation.suspended_at.is_(None),
        )
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Pull request was not found")
    pull_request, repository, installation = row

    try:
        remote_data, remote_files, has_more = await fetch_pull_request_detail(
            installation.installation_id,
            repository.full_name,
            pull_request.number,
            page=page,
        )
    except GitHubAppError as error:
        raise HTTPException(status_code=502, detail=str(error)) from None

    def count_value(value: object) -> int:
        return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else 0

    files = [
        GitPullRequestFileResponse(
            filename=str(item.get("filename") or "")[:1000],
            status=str(item.get("status") or "modified")[:40],
            additions=count_value(item.get("additions")),
            deletions=count_value(item.get("deletions")),
            changes=count_value(item.get("changes")),
            previous_filename=(
                str(item["previous_filename"])[:1000]
                if isinstance(item.get("previous_filename"), str)
                else None
            ),
            patch=item.get("patch") if isinstance(item.get("patch"), str) else None,
        )
        for item in remote_files
    ]
    remote_body = remote_data.get("body")
    return GitPullRequestDetailResponse(
        id=pull_request.id,
        repository=repository.full_name,
        repository_url=repository.html_url,
        number=pull_request.number,
        title=pull_request.title,
        state=pull_request.state,
        draft=pull_request.draft,
        author_login=pull_request.author_login,
        head_sha=pull_request.head_sha,
        head_ref=pull_request.head_ref,
        base_ref=pull_request.base_ref,
        html_url=pull_request.html_url,
        last_action=pull_request.last_action,
        updated_at=pull_request.updated_at,
        last_event_at=pull_request.last_event_at,
        body=remote_body if isinstance(remote_body, str) else "",
        additions=count_value(remote_data.get("additions")),
        deletions=count_value(remote_data.get("deletions")),
        changed_files=count_value(remote_data.get("changed_files")),
        files=files,
        page=page,
        has_more=has_more,
    )


def _get_active_pull_request(
    database: Session,
    pull_request_record_id: int,
) -> GitHubPullRequest | None:
    row = database.execute(
        select(GitHubPullRequest)
        .join(GitHubRepository, GitHubPullRequest.repository_record_id == GitHubRepository.id)
        .join(GitHubInstallation, GitHubRepository.installation_record_id == GitHubInstallation.id)
        .where(
            GitHubPullRequest.id == pull_request_record_id,
            GitHubInstallation.suspended_at.is_(None),
        )
    ).first()
    return row[0] if row else None
