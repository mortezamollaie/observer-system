"""Helpers shared by the Telegram routes: Bot API error mapping, serialization and immediate deliveries."""

from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models.telegram import TelegramBot, TelegramChat, TelegramDelivery
from app.services.telegram.api import TelegramApiResult

PAGE_SIZE_DEFAULT = 10


def telegram_api_error(result: TelegramApiResult, *, fallback_status: int = 502) -> HTTPException:
    code = 503 if result.http_status is None else fallback_status
    detail = result.error_message or "Telegram could not complete the request."
    return HTTPException(status_code=code, detail=detail[:500])


def telegram_result_dict(result: TelegramApiResult) -> dict:
    return {
        "ok": result.ok,
        "http_status": result.http_status,
        "response": result.response,
        "error_message": result.error_message,
        "proxy_node_id": result.proxy_node_id,
        "proxy_node_name": result.proxy_node_name,
        "proxy_latency_ms": result.proxy_latency_ms,
    }


def serialize_chat(chat: TelegramChat) -> dict:
    return {
        "id": chat.id,
        "chat_id": chat.chat_id,
        "label": chat.label,
        "chat_type": chat.chat_type,
        "title": chat.title,
        "is_allowed": chat.is_allowed,
        "created_at": chat.created_at,
    }


def serialize_bot(database: Session, bot: TelegramBot) -> dict:
    chats = database.scalars(
        select(TelegramChat).where(TelegramChat.bot_id == bot.id).order_by(TelegramChat.created_at, TelegramChat.id)
    ).all()
    return {
        "id": bot.id,
        "name": bot.name,
        "telegram_user_id": bot.telegram_user_id,
        "username": bot.username,
        "first_name": bot.first_name,
        "is_active": bot.is_active,
        "created_at": bot.created_at,
        "chats": [serialize_chat(chat) for chat in chats],
    }


def serialize_delivery(delivery: TelegramDelivery) -> dict:
    return {
        "id": delivery.id,
        "source_type": delivery.source_type,
        "source_id": delivery.source_id,
        "source_name": delivery.source_name,
        "bot_name": delivery.bot_name,
        "chat_id": delivery.chat_id,
        "chat_name": delivery.chat_name,
        "message_text": delivery.message_text,
        "status": delivery.status,
        "attempt_count": delivery.attempt_count,
        "http_status": delivery.http_status,
        "telegram_response": delivery.telegram_response,
        "attempt_history": delivery.attempt_history or [],
        "telegram_message_id": delivery.telegram_message_id,
        "error_message": delivery.error_message,
        "proxy_node_id": delivery.proxy_node_id,
        "proxy_node_name": delivery.proxy_node_name,
        "proxy_latency_ms": delivery.proxy_latency_ms,
        "created_at": delivery.created_at,
        "last_attempt_at": delivery.last_attempt_at,
        "sent_at": delivery.sent_at,
    }


def save_immediate_delivery(
    database: Session,
    *,
    event_key: str,
    source_name: str,
    bot: TelegramBot,
    chat: TelegramChat,
    message_text: str,
    result: TelegramApiResult,
) -> TelegramDelivery:
    response = result.response
    message = response.get("result") if isinstance(response, dict) else None
    record = TelegramDelivery(
        event_key=event_key,
        source_type="test",
        source_id=chat.id,
        source_name=source_name,
        bot_id=bot.id,
        bot_name=bot.name,
        chat_record_id=chat.id,
        chat_id=chat.chat_id,
        chat_name=chat.label or chat.title or chat.chat_id,
        message_text=message_text,
        status="sent" if result.ok else "failed",
        attempt_count=1,
        http_status=result.http_status,
        telegram_response=result.response,
        attempt_history=[{
            "attempt": 1,
            "http_status": result.http_status,
            "response": result.response,
            "error_message": result.error_message,
            "proxy_node_name": result.proxy_node_name,
            "proxy_latency_ms": result.proxy_latency_ms,
            "attempted_at": datetime.now(timezone.utc).isoformat(),
        }],
        telegram_message_id=message.get("message_id") if isinstance(message, dict) else None,
        error_message=result.error_message[:1000],
        proxy_node_id=result.proxy_node_id,
        proxy_node_name=result.proxy_node_name,
        proxy_latency_ms=result.proxy_latency_ms,
        last_attempt_at=datetime.now(timezone.utc),
        next_attempt_at=datetime.now(timezone.utc),
        sent_at=datetime.now(timezone.utc) if result.ok else None,
    )
    database.add(record)
    database.commit()
    database.refresh(record)
    return record
