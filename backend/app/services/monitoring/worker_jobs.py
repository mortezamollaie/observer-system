"""Run worker tasks while recording their most recent execution in the database."""

import logging
from collections.abc import Callable
from datetime import datetime
from typing import TypeVar

from app.core.clock import utc_now
from app.db.models.monitoring import WorkerJobStatus
from app.db.session import SessionLocal

logger = logging.getLogger(__name__)


T = TypeVar("T")


def worker_job_catalog() -> list[dict[str, str]]:
    """Describe the recurring monitoring tasks configured in the worker."""
    return [
        {
            "job_id": "server-ssh-check",
            "name": "SSH, resource, and container checks",
            "schedule": "Every minute",
            "description": "Checks active servers at the configured interval and refreshes container inventory every five minutes over the same SSH session.",
        },
        {
            "job_id": "server-history-retention",
            "name": "Extended history cleanup",
            "schedule": "Daily",
            "description": "Removes SSH check, service, audit, command, and outage history older than 180 days.",
        },
        {
            "job_id": "server-log-retention",
            "name": "Server log history cleanup",
            "schedule": "Hourly",
            "description": "Removes saved server log query history older than 7 days.",
        },
        {
            "job_id": "server-metrics-retention",
            "name": "Resource metrics cleanup",
            "schedule": "Hourly",
            "description": "Removes CPU, memory, disk, load, and network samples older than 7 days.",
        },
        {
            "job_id": "server-service-probes",
            "name": "Service checks",
            "schedule": "Every minute",
            "description": "Runs due TCP, HTTP, and HTTPS checks.",
        },
        {
            "job_id": "uptime-checks",
            "name": "Uptime checks",
            "schedule": "Every two minutes",
            "description": "Checks configured HTTP endpoints concurrently and keeps the latest 40 results per endpoint.",
        },
        {
            "job_id": "server-alerts",
            "name": "Server alert evaluation",
            "schedule": "Every minute",
            "description": "Evaluates server health and resource alert policies.",
        },
        {
            "job_id": "domain-dns-binding",
            "name": "Domain DNS binding checks",
            "schedule": "Every 30 minutes",
            "description": "Checks whether each project-pool domain resolves to its selected server address.",
        },
        {
            "job_id": "project-pool-build-folder-cleanup",
            "name": "Unused project build folder cleanup",
            "schedule": "Every minute (folders expire after one hour)",
            "description": "Removes Observer-created project build folders after one unused hour, while retaining folders with a matching Docker container.",
        },
        {
            "job_id": "container-database-backups",
            "name": "Database container backups",
            "schedule": "Every 5 seconds",
            "description": "Runs queued and due read-only database exports over pinned SSH and streams them to S3.",
        },
        {
            "job_id": "backup-sync",
            "name": "Backup bucket sync",
            "schedule": "Every 15 minutes",
            "description": "Syncs object inventory for project buckets on active S3 accounts and applies each project's retention policy.",
        },
        {
            "job_id": "backup-alerts",
            "name": "Backup health alerts",
            "schedule": "Every 5 minutes",
            "description": "Sends the alert webhook when a project's backup health changes between healthy, stale, and missing.",
        },
    ]


def _save_job_state(
    job_id: str,
    *,
    started_at: datetime | None = None,
    finished_at: datetime | None = None,
    status: str,
    result_count: int | None = None,
) -> None:
    try:
        with SessionLocal() as database:
            state = database.get(WorkerJobStatus, job_id)
            if state is None:
                state = WorkerJobStatus(job_id=job_id)
                database.add(state)
            if started_at is not None:
                state.last_started_at = started_at
            if finished_at is not None:
                state.last_finished_at = finished_at
            state.last_status = status
            state.last_result_count = result_count
            database.commit()
    except Exception:
        # Status recording must not prevent a worker task from doing its actual work.
        logger.exception("Could not persist worker status for job %s", job_id)


def run_tracked_job(job_id: str, task: Callable[[], T]) -> T:
    """Execute a job and persist its start, finish, result, and outcome."""
    started_at = utc_now()
    _save_job_state(job_id, started_at=started_at, status="running")
    try:
        result = task()
    except Exception:
        _save_job_state(job_id, finished_at=utc_now(), status="failed")
        logger.exception("Scheduled worker job %s failed", job_id)
        raise

    _save_job_state(
        job_id,
        finished_at=utc_now(),
        status="success",
        result_count=result if type(result) is int else None,
    )
    return result
