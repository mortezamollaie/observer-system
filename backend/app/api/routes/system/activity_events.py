"""Activity feed of finished command runs and deployments for toasts."""

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db
from app.api.routes.commands.common import project_is_accessible
from app.core.clock import utc_now
from app.db.models.commands import ServerCommandProject, ServerCommandRun
from app.db.models.deployments import AutoDeploymentDelivery, AutoDeploymentProject
from app.db.models.users import User
from app.services.access.features import has_feature_access

router = APIRouter(prefix="/api/v1/activity", tags=["activity"])


MAX_CURSOR_AGE = timedelta(minutes=5)


def _utc_iso(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


@router.get("/events")
def list_activity_events(
    after: datetime | None = Query(default=None),
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    """Return new run completions and matching GitHub deployment webhook events."""
    now = utc_now()
    if after is None:
        return {"cursor": _utc_iso(now), "events": []}

    if after.tzinfo is None:
        after = after.replace(tzinfo=timezone.utc)
    after = min(after.astimezone(timezone.utc), now)
    after = max(after, now - MAX_CURSOR_AGE)

    events: list[dict] = []
    run_rows = database.execute(
        select(ServerCommandRun, ServerCommandProject, AutoDeploymentProject.id, AutoDeploymentProject.name)
        .join(ServerCommandProject, ServerCommandProject.id == ServerCommandRun.project_id)
        .outerjoin(
            AutoDeploymentDelivery,
            AutoDeploymentDelivery.command_run_id == ServerCommandRun.id,
        )
        .outerjoin(
            AutoDeploymentProject,
            AutoDeploymentProject.id == AutoDeploymentDelivery.project_id,
        )
        .where(
            ServerCommandRun.finished_at.is_not(None),
            ServerCommandRun.finished_at > after,
            ServerCommandRun.finished_at <= now,
            ServerCommandRun.status.in_(("success", "failed")),
        )
        .order_by(ServerCommandRun.finished_at, ServerCommandRun.id)
    ).all()

    seen_run_ids: set[int] = set()
    for run, project, deployment_id, deployment_name in run_rows:
        if run.id in seen_run_ids:
            continue
        can_access_command = bool(project and project_is_accessible(user, project, database))
        can_access_deployment = bool(
            deployment_id is not None and has_feature_access(user, "deployments", deployment_id)
        )
        if not can_access_command and not can_access_deployment:
            continue
        seen_run_ids.add(run.id)

        succeeded = run.status == "success"
        if deployment_name and can_access_deployment:
            subject = f'Auto deployment “{deployment_name}”'
        elif run.scope == "command":
            results = run.command_results if isinstance(run.command_results, list) else []
            command_name = next(
                (item.get("name") for item in results if isinstance(item, dict) and item.get("name")),
                "Command",
            )
            subject = f'Command “{command_name}”'
        else:
            subject = f'Command project “{project.name}”'

        events.append({
            "id": f"command-run:{run.id}",
            "state": "completed" if succeeded else "failed",
            "message": f"{subject} {'completed' if succeeded else 'failed'}.",
            "occurred_at": _utc_iso(run.finished_at),
        })

    if user.is_admin or has_feature_access(user, "deployments"):
        deliveries = database.execute(
            select(AutoDeploymentDelivery, AutoDeploymentProject.id, AutoDeploymentProject.name)
            .join(AutoDeploymentProject, AutoDeploymentProject.id == AutoDeploymentDelivery.project_id)
            .where(
                AutoDeploymentProject.provider == "github",
                AutoDeploymentProject.is_archived.is_(False),
                AutoDeploymentDelivery.status.in_(("queued", "failed")),
                AutoDeploymentDelivery.received_at > after,
                AutoDeploymentDelivery.received_at <= now,
            )
            .order_by(AutoDeploymentDelivery.received_at, AutoDeploymentDelivery.id)
        ).all()
        for delivery, deployment_id, deployment_name in deliveries:
            if not has_feature_access(user, "deployments", deployment_id):
                continue
            started = delivery.status == "queued"
            action = "started" if started else "failed to start"
            events.append({
                "id": f"github-webhook:{delivery.id}",
                "state": "started" if started else "failed",
                "message": f'Auto deployment “{deployment_name}” {action}.',
                "occurred_at": _utc_iso(delivery.received_at),
            })

    events.sort(key=lambda event: (event["occurred_at"], event["id"]))
    return {"cursor": _utc_iso(now), "events": events}
