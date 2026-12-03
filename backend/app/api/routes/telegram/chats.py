"""Chats a bot can deliver to: adding, approval, removal and test messages."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.api.routes.telegram.common import (
    save_immediate_delivery,
    serialize_chat,
    serialize_delivery,
    telegram_api_error,
)
from app.core.crypto import decrypt_credential
from app.db.models.telegram import TelegramBot, TelegramChat, TelegramDelivery
from app.db.models.users import User
from app.schemas.telegram import ChatApprovalPayload, ChatCreatePayload
from app.services.telegram.api import telegram_api_request

router = APIRouter(prefix="/api/v1/telegram", tags=["telegram"])


@router.post("/bots/{bot_id}/chats", status_code=status.HTTP_201_CREATED)
def add_chat(
    bot_id: int,
    payload: ChatCreatePayload,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    bot = database.get(TelegramBot, bot_id)
    if bot is None or not bot.is_active:
        raise HTTPException(status_code=404, detail="Active Telegram bot not found")
    token = decrypt_credential(bot.token_encrypted)
    chat_result = telegram_api_request(database, token, "getChat", {"chat_id": payload.chat_id})
    if not chat_result.ok:
        raise telegram_api_error(chat_result, fallback_status=422)
    details = chat_result.response.get("result") if isinstance(chat_result.response, dict) else None
    if not isinstance(details, dict) or details.get("type") not in {"private", "group", "supergroup", "channel"}:
        raise HTTPException(status_code=422, detail="This Telegram chat type cannot receive messages")
    canonical_id = str(details.get("id") or "")
    if not canonical_id:
        raise HTTPException(status_code=502, detail="Telegram returned an invalid chat")

    if details["type"] != "private":
        member_result = telegram_api_request(
            database,
            token,
            "getChatMember",
            {"chat_id": canonical_id, "user_id": bot.telegram_user_id},
        )
        if not member_result.ok:
            raise telegram_api_error(member_result, fallback_status=422)
        member = member_result.response.get("result") if isinstance(member_result.response, dict) else None
        member_status = member.get("status") if isinstance(member, dict) else None
        if member_status in {"left", "kicked"} or not member_status:
            raise HTTPException(status_code=422, detail="Add the bot to this group or channel before saving it")
        if details["type"] == "channel":
            if member_status not in {"administrator", "creator"}:
                raise HTTPException(status_code=422, detail="The bot must be an administrator in this channel")
            if member_status == "administrator" and member.get("can_post_messages") is False:
                raise HTTPException(status_code=422, detail="The bot needs permission to post messages in this channel")
        if member_status == "restricted" and (member.get("is_member") is False or member.get("can_send_messages") is False):
            raise HTTPException(status_code=422, detail="The bot cannot send messages in this group")

    display_title = str(details.get("title") or details.get("username") or canonical_id)[:160]
    chat = TelegramChat(
        bot_id=bot.id,
        chat_id=canonical_id,
        label=payload.label or display_title,
        chat_type=details["type"],
        title=display_title,
        is_allowed=True,
    )
    database.add(chat)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=409, detail="This chat is already connected to the bot") from None
    database.refresh(chat)
    return serialize_chat(chat)


@router.patch("/chats/{chat_record_id}/approval")
def update_chat_approval(
    chat_record_id: int,
    payload: ChatApprovalPayload,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    chat = database.scalar(
        select(TelegramChat)
        .where(TelegramChat.id == chat_record_id)
        .with_for_update()
    )
    if chat is None:
        raise HTTPException(status_code=404, detail="Telegram chat not found")
    chat.is_allowed = payload.is_allowed
    database.commit()
    database.refresh(chat)
    return serialize_chat(chat)


@router.delete("/chats/{chat_record_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_chat(
    chat_record_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> None:
    chat = database.get(TelegramChat, chat_record_id)
    if chat is None:
        raise HTTPException(status_code=404, detail="Telegram chat not found")
    pending = database.scalars(select(TelegramDelivery).where(
        TelegramDelivery.chat_record_id == chat.id,
        TelegramDelivery.status == "queued",
    )).all()
    for delivery in pending:
        delivery.status = "failed"
        delivery.error_message = "The Telegram chat was removed before delivery."
    database.delete(chat)
    database.commit()


@router.post("/chats/{chat_record_id}/test")
def test_chat(
    chat_record_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    chat = database.scalar(
        select(TelegramChat)
        .where(TelegramChat.id == chat_record_id)
        .with_for_update()
    )
    bot = database.get(TelegramBot, chat.bot_id) if chat else None
    if chat is None or bot is None or not bot.is_active:
        raise HTTPException(status_code=404, detail="Active Telegram chat not found")
    if not chat.is_allowed:
        raise HTTPException(status_code=403, detail="Allow this Telegram chat before sending a test message")
    message = "✅🤖 Observer Telegram connection test\n🔐 This chat is saved in Observer's approved Telegram destinations."
    result = telegram_api_request(
        database,
        decrypt_credential(bot.token_encrypted),
        "sendMessage",
        {"chat_id": chat.chat_id, "text": message, "disable_web_page_preview": True},
    )
    record = save_immediate_delivery(
        database,
        event_key=f"test:{uuid.uuid4()}",
        source_name="Test message",
        bot=bot,
        chat=chat,
        message_text=message,
        result=result,
    )
    return serialize_delivery(record)
