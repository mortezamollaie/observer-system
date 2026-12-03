"""GitHub App webhook receiver that keeps installations and pull requests in sync."""

import hashlib
import hmac
import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.core.config import get_settings
from app.db.models.github import GitHubInstallation
from app.services.git.github_app import (
    GitHubAppError,
    fetch_installation_bundle,
    remove_installation,
    sync_installation,
    sync_pull_request,
)

router = APIRouter(prefix="/api/v1/git", tags=["git"])


MAX_WEBHOOK_BODY_BYTES = 2 * 1024 * 1024


@router.post("/webhook")
async def receive_webhook(request: Request, database: Session = Depends(get_db)) -> dict[str, bool]:
    settings = get_settings()
    secret = settings.github_app_webhook_secret.strip()
    if not secret:
        raise HTTPException(status_code=503, detail="GitHub webhook secret is not configured")

    body = await request.body()
    if len(body) > MAX_WEBHOOK_BODY_BYTES:
        raise HTTPException(status_code=413, detail="GitHub webhook payload is too large")
    signature = request.headers.get("X-Hub-Signature-256", "")
    expected_signature = "sha256=" + hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(signature, expected_signature):
        raise HTTPException(status_code=401, detail="Invalid GitHub webhook signature")

    event_name = request.headers.get("X-GitHub-Event", "")
    try:
        payload = json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise HTTPException(status_code=400, detail="Invalid GitHub webhook payload") from None
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Invalid GitHub webhook payload")
    if event_name == "ping":
        return {"ok": True}

    installation_data = payload.get("installation")
    installation_id = installation_data.get("id") if isinstance(installation_data, dict) else None
    if not isinstance(installation_id, int) or installation_id <= 0:
        return {"ok": True}

    action = payload.get("action")
    known_installation = database.scalar(
        select(GitHubInstallation.id).where(GitHubInstallation.installation_id == installation_id)
    ) is not None
    if not known_installation:
        # Anyone can install a public GitHub App. Only installations an administrator
        # completed through the signed setup callback are tracked; the callback
        # performs the first sync itself, so early webhooks can be ignored safely.
        return {"ok": True}
    try:
        if event_name == "installation" and action == "deleted":
            remove_installation(database, installation_id)
            database.commit()
        elif event_name == "installation" and action == "suspend":
            installation = database.scalar(
                select(GitHubInstallation).where(GitHubInstallation.installation_id == installation_id)
            )
            if installation:
                installation.suspended_at = datetime.now(timezone.utc)
                database.commit()
        elif event_name == "installation" and action in {"created", "unsuspend", "new_permissions_accepted"}:
            remote_installation, repositories = await fetch_installation_bundle(installation_id)
            sync_installation(database, installation_id, remote_installation, repositories)
            database.commit()
        elif event_name == "installation_repositories":
            remote_installation, repositories = await fetch_installation_bundle(installation_id)
            added_ids: set[int] = set()
            added_repositories = payload.get("repositories_added")
            if isinstance(added_repositories, list):
                added_ids = {
                    item["id"] for item in added_repositories
                    if isinstance(item, dict) and isinstance(item.get("id"), int)
                }
            sync_installation(
                database,
                installation_id,
                remote_installation,
                repositories,
                repositories_added_ids=added_ids,
            )
            database.commit()
        elif event_name == "pull_request":
            repository_data = payload.get("repository")
            pull_request_data = payload.get("pull_request")
            if isinstance(repository_data, dict) and isinstance(pull_request_data, dict):
                sync_pull_request(
                    database,
                    installation_id,
                    repository_data,
                    pull_request_data,
                    str(action or ""),
                )
                database.commit()
    except GitHubAppError:
        database.rollback()
        raise HTTPException(status_code=502, detail="GitHub installation synchronization failed") from None
    return {"ok": True}
