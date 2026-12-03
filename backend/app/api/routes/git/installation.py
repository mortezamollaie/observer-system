"""GitHub App configuration status, install links and the post-install callback."""

import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.core.config import get_settings
from app.db.models.github import GitHubInstallation, GitHubInstallAttempt, GitHubRepository
from app.db.models.users import User
from app.schemas.git import (
    GitConfigurationResponse,
    GitInstallationCallback,
    GitInstallationResult,
    GitInstallUrlResponse,
)
from app.services.git.github_app import GitHubAppError, fetch_installation_bundle, sync_installation

router = APIRouter(prefix="/api/v1/git", tags=["git"])


INSTALL_STATE_TTL = timedelta(minutes=30)


def _valid_configuration() -> tuple[bool, list[str]]:
    settings = get_settings()
    valid_slug = bool(re.fullmatch(r"[A-Za-z0-9-]+", settings.github_app_slug.strip()))
    valid_app_id = settings.github_app_id.strip().isdigit()
    public_url = settings.normalized_observer_public_url
    missing: list[str] = []
    if not public_url or not public_url.startswith("https://"):
        missing.append("OBSERVER_PUBLIC_URL")
    if not valid_app_id:
        missing.append("GITHUB_APP_ID")
    if not valid_slug:
        missing.append("GITHUB_APP_SLUG")
    if not settings.github_app_private_key.strip():
        missing.append("GITHUB_APP_PRIVATE_KEY")
    if not settings.github_app_webhook_secret.strip():
        missing.append("GITHUB_APP_WEBHOOK_SECRET")
    return not missing, missing


@router.get("/configuration", response_model=GitConfigurationResponse)
def get_git_configuration(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> GitConfigurationResponse:
    settings = get_settings()
    configured, missing = _valid_configuration()
    public_url = settings.normalized_observer_public_url
    valid_slug = bool(re.fullmatch(r"[A-Za-z0-9-]+", settings.github_app_slug.strip()))
    return GitConfigurationResponse(
        app_configured=configured,
        installation_count=database.scalar(
            select(func.count(GitHubInstallation.id)).where(GitHubInstallation.suspended_at.is_(None))
        ) or 0,
        missing_configuration=missing,
        setup_url=f"{public_url}/git/callback" if public_url else None,
        webhook_url=f"{public_url}/api/v1/git/webhook" if public_url else None,
        installation_url=(
            f"https://github.com/apps/{settings.github_app_slug.strip()}/installations/new"
            if valid_slug
            else None
        ),
    )


@router.post("/install-url", response_model=GitInstallUrlResponse)
def create_install_url(
    user: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> GitInstallUrlResponse:
    configured, missing = _valid_configuration()
    if not configured:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Configure these environment variables first: {', '.join(missing)}",
        )

    settings = get_settings()
    state = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    database.execute(
        delete(GitHubInstallAttempt).where(GitHubInstallAttempt.expires_at < now)
    )
    database.add(
        GitHubInstallAttempt(
            state_hash=hashlib.sha256(state.encode("utf-8")).hexdigest(),
            user_id=user.id,
            expires_at=now + INSTALL_STATE_TTL,
        )
    )
    database.commit()
    query = urlencode({"state": state})
    return GitInstallUrlResponse(
        installation_url=(
            f"https://github.com/apps/{settings.github_app_slug.strip()}/installations/new?{query}"
        )
    )


def _as_utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


@router.post("/callback", response_model=GitInstallationResult)
async def complete_installation(
    payload: GitInstallationCallback,
    user: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> GitInstallationResult:
    configured, missing = _valid_configuration()
    if not configured:
        raise HTTPException(status_code=409, detail=f"GitHub App configuration is incomplete: {', '.join(missing)}")
    if payload.setup_action not in {"install", "update"}:
        raise HTTPException(status_code=400, detail="Unsupported GitHub installation action")

    state_hash = hashlib.sha256(payload.state.encode("utf-8")).hexdigest()
    attempt = database.scalar(
        select(GitHubInstallAttempt)
        .where(GitHubInstallAttempt.state_hash == state_hash)
        .with_for_update()
    )
    now = datetime.now(timezone.utc)
    if attempt is None or attempt.user_id != user.id:
        raise HTTPException(status_code=400, detail="GitHub installation state is invalid or expired")
    if attempt.consumed_at is not None:
        if attempt.completed_installation_id != payload.installation_id:
            raise HTTPException(status_code=400, detail="GitHub installation state is invalid or expired")
        installation = database.scalar(
            select(GitHubInstallation).where(
                GitHubInstallation.installation_id == payload.installation_id
            )
        )
        if installation is None:
            raise HTTPException(status_code=400, detail="GitHub installation is no longer available")
        repository_count = database.scalar(
            select(func.count(GitHubRepository.id)).where(
                GitHubRepository.installation_record_id == installation.id
            )
        ) or 0
        return GitInstallationResult(
            installation_id=installation.installation_id,
            account_login=installation.account_login,
            repository_count=repository_count,
        )
    if _as_utc(attempt.expires_at) < now:
        raise HTTPException(status_code=400, detail="GitHub installation state is invalid or expired")

    try:
        installation_data, repositories = await fetch_installation_bundle(payload.installation_id)
        installation = sync_installation(
            database,
            payload.installation_id,
            installation_data,
            repositories,
            created_by_user_id=user.id,
        )
    except GitHubAppError as error:
        database.rollback()
        raise HTTPException(status_code=502, detail=str(error)) from None

    attempt.consumed_at = now
    attempt.completed_installation_id = installation.installation_id
    database.commit()
    return GitInstallationResult(
        installation_id=installation.installation_id,
        account_login=installation.account_login,
        repository_count=len(repositories),
    )
