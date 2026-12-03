"""Observer runtime information: database, API process and worker status."""

import time

from fastapi import APIRouter, Depends
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.db.models.monitoring import WorkerJobStatus
from app.db.models.users import User
from app.db.session import engine
from app.services.monitoring.worker_jobs import worker_job_catalog

router = APIRouter(prefix="/api/v1/information", tags=["information"])


_PROCESS_STARTED_AT = time.monotonic()


@router.get("")
def read_information(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    """Return non-sensitive, read-only health and database information."""
    database.execute(text("SELECT 1"))

    database_size_bytes = None
    if engine.dialect.name == "postgresql":
        database_size_bytes = database.scalar(
            text("SELECT pg_database_size(current_database())")
        )

    states = {
        row.job_id: row
        for row in database.scalars(select(WorkerJobStatus)).all()
    }
    jobs = []
    for definition in worker_job_catalog():
        state = states.get(definition["job_id"])
        jobs.append({
            **definition,
            "last_started_at": state.last_started_at.isoformat() if state and state.last_started_at else None,
            "last_finished_at": state.last_finished_at.isoformat() if state and state.last_finished_at else None,
            "last_status": state.last_status if state else "never",
        })

    database_engine = {
        "postgresql": "PostgreSQL",
        "sqlite": "SQLite",
        "mysql": "MySQL",
        "mariadb": "MariaDB",
    }.get(engine.dialect.name, engine.dialect.name)

    return {
        "api_status": "operational",
        "api_uptime_seconds": max(0, int(time.monotonic() - _PROCESS_STARTED_AT)),
        "database": {
            "engine": database_engine,
            "status": "connected",
            "size_bytes": int(database_size_bytes) if database_size_bytes is not None else None,
        },
        "worker_jobs": jobs,
    }
