"""HTTP uptime monitors and their recent checks."""

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db, require_admin
from app.db.models.monitoring import UptimeCheck, UptimeMonitor
from app.db.models.users import User
from app.schemas.uptime import UptimeCheckResponse, UptimeMonitorCreate, UptimeMonitorResponse
from app.services.monitoring.uptime import check_uptime_monitor, normalize_monitor_url

router = APIRouter(prefix="/api/v1/uptime", tags=["uptime"])


def serialize_monitor(monitor: UptimeMonitor, checks: list[UptimeCheck]) -> UptimeMonitorResponse:
    return UptimeMonitorResponse(
        id=monitor.id,
        title=monitor.title,
        url=monitor.url,
        created_at=monitor.created_at,
        checks=[
            UptimeCheckResponse(
                id=check.id,
                status=check.status,
                status_code=check.status_code,
                latency_ms=check.latency_ms,
                error_message=check.error_message,
                checked_at=check.checked_at,
            )
            for check in checks
        ],
    )


@router.get("", response_model=list[UptimeMonitorResponse])
def list_monitors(
    _: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> list[UptimeMonitorResponse]:
    monitors = database.scalars(select(UptimeMonitor).order_by(UptimeMonitor.created_at.desc(), UptimeMonitor.id.desc())).all()
    if not monitors:
        return []

    monitor_ids = [monitor.id for monitor in monitors]
    checks = database.scalars(
        select(UptimeCheck)
        .where(UptimeCheck.monitor_id.in_(monitor_ids))
        .order_by(UptimeCheck.monitor_id.asc(), UptimeCheck.checked_at.asc(), UptimeCheck.id.asc())
    ).all()
    checks_by_monitor: dict[int, list[UptimeCheck]] = {monitor_id: [] for monitor_id in monitor_ids}
    for check in checks:
        checks_by_monitor[check.monitor_id].append(check)
    return [serialize_monitor(monitor, checks_by_monitor[monitor.id]) for monitor in monitors]


@router.post("", response_model=UptimeMonitorResponse, status_code=status.HTTP_201_CREATED)
def create_monitor(
    payload: UptimeMonitorCreate,
    background_tasks: BackgroundTasks,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> UptimeMonitorResponse:
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Enter a title for this monitor")
    monitor = UptimeMonitor(title=title, url=normalize_monitor_url(payload.url))
    database.add(monitor)
    database.commit()
    database.refresh(monitor)
    background_tasks.add_task(check_uptime_monitor, monitor.id)
    return serialize_monitor(monitor, [])


@router.delete("/{monitor_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_monitor(
    monitor_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> Response:
    monitor = database.get(UptimeMonitor, monitor_id)
    if not monitor:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Uptime monitor not found")
    database.delete(monitor)
    database.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
