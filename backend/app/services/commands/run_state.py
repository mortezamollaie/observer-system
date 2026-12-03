"""Command run progress, cancellation, notifications, serialization and crash recovery."""

from sqlalchemy import select

from app.core.clock import utc_now
from app.db.models.commands import ServerCommandProject, ServerCommandRun, ServerCommandTag
from app.db.models.users import User
from app.db.session import SessionLocal
from app.services.telegram.api import enqueue_telegram_notification
from app.services.telegram.messages import build_command_notification


def mark_cancelled_steps(commands: list[dict]) -> list[dict]:
    finished_at = utc_now().isoformat()
    for command in commands:
        if command.get("status") == "running":
            command["status"] = "cancelled"
            command["finished_at"] = finished_at
            command["error_message"] = "Command stopped by a user."
        elif command.get("status") == "pending":
            command["status"] = "skipped"
            command["error_message"] = "Skipped because the command run was stopped."
    return commands


def command_run_stop_requested(run_id: int) -> bool:
    with SessionLocal() as database:
        current_status = database.scalar(
            select(ServerCommandRun.status).where(ServerCommandRun.id == run_id)
        )
    return current_status is None or current_status in {"stopping", "cancelled"}


def enqueue_command_run_notifications(database, run: ServerCommandRun) -> None:
    """Snapshot the configured success/failure route for a command category run."""
    project = database.get(ServerCommandProject, run.project_id)
    category = database.get(ServerCommandTag, project.tag_id) if project and project.tag_id else None
    if project is None or category is None:
        return
    if run.status not in {"success", "failed"}:
        return
    outcome = "success" if run.status == "success" else "failure"
    actor = database.get(User, run.triggered_by_user_id) if run.triggered_by_user_id else None
    actor_name = (actor.full_name or actor.email) if actor else "Automation / webhook"
    message = build_command_notification(
        category_name=category.name,
        project_name=project.name,
        run=run,
        actor_name=actor_name,
    )
    enqueue_telegram_notification(
        database,
        target_type=f"category_{outcome}",
        target_id=category.id,
        event_key=f"command-run:{run.id}:category:{category.id}:{outcome}",
        source_type="command",
        source_id=run.id,
        source_name=f"{category.name}: {project.name}",
        message_text=message,
    )


def save_run_progress(run_id: int, results: list[dict]) -> None:
    with SessionLocal() as database:
        run = database.get(ServerCommandRun, run_id)
        if run:
            run.command_results = results
            run.revision = (run.revision or 0) + 1
            database.commit()


def serialize_command_run(run: ServerCommandRun) -> dict:
    return {
        "id": run.id,
        "project_id": run.project_id,
        "server_name": run.server_name,
        "server_address": run.server_address,
        "working_directory": run.working_directory,
        "project_type": run.project_type or "SSC",
        "triggered_by_user_id": run.triggered_by_user_id,
        "scope": run.scope,
        "status": run.status,
        "command_results": run.command_results or [],
        "revision": run.revision or 0,
        "started_at": run.started_at,
        "finished_at": run.finished_at,
    }


def mark_interrupted_command_runs() -> None:
    """Close runs left active by a command worker process restart."""
    with SessionLocal() as database:
        runs = database.scalars(
            select(ServerCommandRun).where(ServerCommandRun.status.in_(["running", "stopping"]))
        ).all()
        for run in runs:
            results = list(run.command_results or [])
            if run.status == "stopping":
                results = mark_cancelled_steps(results)
                run.status = "cancelled"
            else:
                marked_failure = False
                for item in results:
                    if item.get("status") == "running" or (
                        item.get("status") == "pending" and not marked_failure
                    ):
                        item["status"] = "failed"
                        item["finished_at"] = utc_now().isoformat()
                        item["error_message"] = "Execution interrupted because the command worker restarted."
                        marked_failure = True
                    elif item.get("status") == "pending":
                        item["status"] = "skipped"
                run.status = "failed"
            run.command_results = results
            run.finished_at = utc_now()
            run.variables_encrypted = ""
            run.revision = (run.revision or 0) + 1
            enqueue_command_run_notifications(database, run)
        if runs:
            database.commit()
