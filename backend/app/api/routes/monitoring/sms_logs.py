"""SMS delivery log listing and provider responses."""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db
from app.db.models.monitoring import SmsDeliveryLog
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.services.access.servers import visible_server_filter

router = APIRouter(prefix="/api/v1/sms-logs", tags=["SMS logs"])


def _log_query(user: User, database: Session):
    statement = (
        select(SmsDeliveryLog)
        .outerjoin(MonitoredServer, SmsDeliveryLog.server_id == MonitoredServer.id)
    )
    if not user.is_admin:
        visible_servers = visible_server_filter(user, database)
        statement = statement.where(
            SmsDeliveryLog.server_id.is_not(None),
            visible_servers,
        )
    return statement


@router.get("")
def list_sms_logs(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    statement = _log_query(user, database)
    total = database.scalar(
        select(func.count()).select_from(statement.subquery())
    ) or 0
    entries = database.scalars(
        statement
        .order_by(SmsDeliveryLog.created_at.desc(), SmsDeliveryLog.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [
            {
                "id": entry.id,
                "server_id": entry.server_id,
                "server_name": entry.server_name,
                "provider": entry.provider,
                "message_type": entry.message_type,
                "metric": entry.metric,
                "current_value": entry.current_value,
                "threshold_value": entry.threshold_value,
                "recipient": f"****{entry.recipient_last4}" if entry.recipient_last4 else "—",
                "status": entry.status,
                "detail": entry.detail,
                "has_provider_response": bool(entry.provider_response),
                "created_at": entry.created_at.isoformat() if entry.created_at else None,
            }
            for entry in entries
        ],
        "page": page,
        "page_size": page_size,
        "total": total,
        "total_pages": max(1, (total + page_size - 1) // page_size),
    }


@router.get("/{log_id}")
def read_sms_log_response(
    log_id: int,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict[str, str | None]:
    entry = database.scalar(_log_query(user, database).where(SmsDeliveryLog.id == log_id))
    if entry is None:
        raise HTTPException(status_code=404, detail="SMS log not found")
    return {
        "provider_response": entry.provider_response,
        "detail": entry.detail,
    }
