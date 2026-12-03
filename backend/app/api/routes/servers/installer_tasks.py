"""Background installer tasks executed by the command worker."""

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from pydantic import ValidationError
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db
from app.api.routes.servers.common import get_accessible_server
from app.db.models.servers import InstallerTask
from app.db.models.users import User
from app.schemas.server_operations import DnsChangePayload, InstallerTaskPayload

router = APIRouter(prefix="/api/v1/servers", tags=["server tools"])


def _serialize_installer_task(task: InstallerTask, *, reused: bool = False, resumed: bool = False) -> dict:
    return {
        "id": task.id,
        "server_id": task.server_id,
        "installer_type": task.installer_type,
        "status": task.status,
        "inputs": task.inputs or {},
        "steps": task.steps or [],
        "platform": task.platform or {},
        "error_message": task.error_message or "",
        "revision": task.revision or 0,
        "created_at": task.created_at,
        "started_at": task.started_at,
        "finished_at": task.finished_at,
        "reused": reused,
        "resumed": resumed,
    }


def _installer_task_access(server_id: int, installer_type: str, user: User, database: Session) -> None:
    if installer_type not in {"dns", "docker", "docker-swarm", "nginx"}:
        raise HTTPException(status_code=404, detail="Installer not found")
    get_accessible_server(database, user, server_id, "viewer")


@router.get("/{server_id}/installer-tasks/{installer_type}")
def list_installer_tasks(
    server_id: int,
    installer_type: str,
    limit: int = Query(default=10, ge=1, le=50),
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> list[dict]:
    _installer_task_access(server_id, installer_type, user, database)
    tasks = database.scalars(
        select(InstallerTask)
        .where(InstallerTask.server_id == server_id, InstallerTask.installer_type == installer_type)
        .order_by(InstallerTask.created_at.desc(), InstallerTask.id.desc())
        .limit(limit)
    ).all()
    return [_serialize_installer_task(task) for task in tasks]


@router.get("/{server_id}/installer-tasks/{installer_type}/{task_id}")
def read_installer_task(
    server_id: int,
    installer_type: str,
    task_id: int,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    _installer_task_access(server_id, installer_type, user, database)
    task = database.scalar(
        select(InstallerTask).where(
            InstallerTask.id == task_id,
            InstallerTask.server_id == server_id,
            InstallerTask.installer_type == installer_type,
        )
    )
    if not task:
        raise HTTPException(status_code=404, detail="Installer task not found")
    return _serialize_installer_task(task)


@router.post("/{server_id}/installer-tasks/{installer_type}")
def create_installer_task(
    server_id: int,
    installer_type: str,
    payload: InstallerTaskPayload | None = Body(default=None),
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    payload = payload or InstallerTaskPayload()
    _installer_task_access(server_id, installer_type, user, database)
    server = get_accessible_server(database, user, server_id, "maintainer")
    if not server.is_active or server.is_setup_pending:
        raise HTTPException(status_code=409, detail="The selected server must be active and finish its initial SSH setup first")

    # Serialize starts for this server so rapid submissions cannot queue duplicate installers.
    database.execute(text("SELECT pg_advisory_xact_lock(9182, :server_id)"), {"server_id": server_id})
    active_task = database.scalar(
        select(InstallerTask)
        .where(
            InstallerTask.server_id == server_id,
            InstallerTask.installer_type == installer_type,
            InstallerTask.status.in_(["queued", "running"]),
        )
        .order_by(InstallerTask.created_at.desc(), InstallerTask.id.desc())
        .limit(1)
    )
    if active_task:
        return _serialize_installer_task(active_task, reused=True)

    task_inputs: dict = {}
    if installer_type == "dns":
        try:
            dns_payload = DnsChangePayload.model_validate({"nameservers": payload.nameservers})
        except ValidationError as error:
            raise HTTPException(status_code=422, detail=error.errors(include_context=False)) from None
        task_inputs = {"nameservers": dns_payload.nameservers}
    elif installer_type == "docker-swarm":
        try:
            swarm_payload = InstallerTaskPayload.model_validate({"advertise_addr": payload.advertise_addr})
        except ValidationError as error:
            raise HTTPException(status_code=422, detail=error.errors(include_context=False)) from None
        task_inputs = {"advertise_addr": swarm_payload.advertise_addr}

    task = InstallerTask(
        server_id=server_id,
        triggered_by_user_id=user.id,
        installer_type=installer_type,
        status="queued",
        inputs=task_inputs,
        steps=[],
        platform={},
        revision=1,
    )
    database.add(task)
    database.commit()
    database.refresh(task)
    return _serialize_installer_task(task)
