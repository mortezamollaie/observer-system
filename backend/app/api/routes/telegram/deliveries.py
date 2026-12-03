"""Telegram delivery history."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.api.routes.telegram.common import PAGE_SIZE_DEFAULT, serialize_delivery
from app.db.models.telegram import TelegramDelivery
from app.db.models.users import User

router = APIRouter(prefix="/api/v1/telegram", tags=["telegram"])


@router.get("/deliveries")
def list_deliveries(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=PAGE_SIZE_DEFAULT, ge=1, le=50),
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    total = database.scalar(select(func.count(TelegramDelivery.id))) or 0
    total_pages = max(1, (total + page_size - 1) // page_size)
    effective_page = min(page, total_pages)
    deliveries = database.scalars(
        select(TelegramDelivery)
        .order_by(TelegramDelivery.created_at.desc(), TelegramDelivery.id.desc())
        .offset((effective_page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [serialize_delivery(item) for item in deliveries],
        "total": total,
        "page": effective_page,
        "page_size": page_size,
        "total_pages": total_pages,
    }
