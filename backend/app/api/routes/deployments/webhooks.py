"""Incoming GitHub and Gitea webhooks that start Auto Deploy runs."""

import hashlib
import json

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.db.models.deployments import AutoDeploymentDelivery, AutoDeploymentProject
from app.services.commands.run_start import start_server_command_project
from app.services.deployments.webhook_payloads import (
    WEBHOOK_MEDIA_TYPES,
    payload_branch_and_commit,
    repository_matches,
    verify_signature,
    webhook_json_text,
)
from app.services.telegram.api import enqueue_telegram_notification
from app.services.telegram.messages import build_deployment_notification

router = APIRouter(prefix="/api/v1/auto-deploy", tags=["auto deployment"])


MAX_WEBHOOK_BODY_BYTES = 1_000_000


@router.post("/webhooks/{webhook_id}", status_code=status.HTTP_202_ACCEPTED)
async def receive_git_webhook(
    webhook_id: str,
    request: Request,
    database: Session = Depends(get_db),
) -> dict:
    project = database.scalar(
        select(AutoDeploymentProject).where(
            AutoDeploymentProject.webhook_id == webhook_id,
            AutoDeploymentProject.is_active.is_(True),
            AutoDeploymentProject.is_archived.is_(False),
        )
    )
    if not project:
        raise HTTPException(status_code=404, detail="Webhook endpoint not found")

    media_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if media_type not in WEBHOOK_MEDIA_TYPES:
        raise HTTPException(status_code=415, detail="Webhook payload must use application/json or form encoding")
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > MAX_WEBHOOK_BODY_BYTES:
                raise HTTPException(status_code=413, detail="Webhook payload is too large")
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid Content-Length") from None
    body_chunks = []
    body_size = 0
    async for chunk in request.stream():
        body_size += len(chunk)
        if body_size > MAX_WEBHOOK_BODY_BYTES:
            raise HTTPException(status_code=413, detail="Webhook payload is too large")
        body_chunks.append(chunk)
    body = b"".join(body_chunks)
    if not verify_signature(project, request, body):
        raise HTTPException(status_code=401, detail="Invalid webhook signature")

    # Serialize deliveries per rule so a redelivery, or the push and merge events of one
    # commit, sees the other's record instead of racing it.
    database.scalar(
        select(AutoDeploymentProject.id).where(AutoDeploymentProject.id == project.id).with_for_update()
    )
    payload_digest = hashlib.sha256(body).hexdigest()
    duplicate = database.scalar(
        select(AutoDeploymentDelivery.id).where(
            AutoDeploymentDelivery.project_id == project.id,
            AutoDeploymentDelivery.payload_digest == payload_digest,
        )
    )
    if duplicate is not None:
        return {"accepted": True, "duplicate": True}

    try:
        payload = json.loads(webhook_json_text(body, media_type))
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise HTTPException(status_code=400, detail="Webhook payload must be valid JSON") from None
    if not isinstance(payload, dict) or not repository_matches(project, payload.get("repository")):
        raise HTTPException(status_code=404, detail="Webhook repository does not match this project")

    if project.provider == "github":
        event_name = request.headers.get("x-github-event", "")
        delivery_id = request.headers.get("x-github-delivery", "")
    else:
        event_name = request.headers.get("x-gitea-event", "")
        delivery_id = request.headers.get("x-gitea-delivery", "")
    branch, commit_sha, event_ready = payload_branch_and_commit(event_name, payload)
    expected_events = {
        "push": {"push"},
        "merge": {"pull_request"},
        "both": {"push", "pull_request"},
    }.get(project.trigger_event, set())
    matches = event_ready and event_name in expected_events and branch == project.branch
    # In "both" mode a merged pull request also sends a push for the same merge commit.
    already_deployed = bool(
        matches and project.trigger_event == "both" and commit_sha
        and database.scalar(
            select(AutoDeploymentDelivery.id).where(
                AutoDeploymentDelivery.project_id == project.id,
                AutoDeploymentDelivery.commit_sha == commit_sha[:64],
                AutoDeploymentDelivery.command_run_id.is_not(None),
            ).limit(1)
        )
    )

    delivery = AutoDeploymentDelivery(
        project_id=project.id,
        provider_delivery_id=delivery_id[:160],
        payload_digest=payload_digest,
        event_name=event_name[:40],
        branch=branch[:255],
        commit_sha=commit_sha[:64],
        status="ignored",
    )
    database.add(delivery)
    database.flush()

    if already_deployed:
        delivery.error_message = "This commit was already deployed by an earlier push or merge event."
    elif matches:
        try:
            run = start_server_command_project(
                project.command_project_id,
                actor_user_id=None,
                command_id=project.command_id,
                allow_queue=True,
                database=database,
            )
            delivery.command_run_id = run["id"]
            delivery.status = "queued"
            enqueue_telegram_notification(
                database,
                target_type="deployment",
                target_id=project.id,
                event_key=f"deployment-delivery:{delivery.id}",
                source_type="deployment",
                source_id=delivery.id,
                source_name=project.name,
                message_text=build_deployment_notification(
                    project=project,
                    payload=payload,
                    event_name=event_name,
                    branch=branch,
                    commit_sha=commit_sha,
                    command_run_id=run["id"],
                ),
            )
        except (LookupError, RuntimeError, ValueError) as error:
            delivery.status = "failed"
            delivery.error_message = str(error)[:500]

    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        duplicate = database.scalar(
            select(AutoDeploymentDelivery.id).where(
                AutoDeploymentDelivery.project_id == project.id,
                AutoDeploymentDelivery.payload_digest == payload_digest,
            )
        )
        if duplicate is not None:
            return {"accepted": True, "duplicate": True}
        raise HTTPException(status_code=409, detail="Could not record webhook delivery") from None

    return {"accepted": True, "duplicate": False, "status": delivery.status}
