"""Telegram bots: listing, adding, verifying, deleting and discovering their chats."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.api.routes.telegram.common import serialize_bot, telegram_api_error, telegram_result_dict
from app.core.crypto import decrypt_credential, encrypt_credential
from app.db.models.telegram import TelegramBot, TelegramChat
from app.db.models.users import User
from app.schemas.telegram import BotCreatePayload
from app.services.telegram.api import telegram_api_request

router = APIRouter(prefix="/api/v1/telegram", tags=["telegram"])


@router.get("/bots")
def list_bots(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> list[dict]:
    bots = database.scalars(select(TelegramBot).order_by(TelegramBot.created_at.desc(), TelegramBot.id.desc())).all()
    return [serialize_bot(database, bot) for bot in bots]


@router.post("/bots", status_code=status.HTTP_201_CREATED)
def create_bot(
    payload: BotCreatePayload,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    result = telegram_api_request(database, payload.token, "getMe", {})
    if not result.ok:
        raise telegram_api_error(result, fallback_status=422)
    identity = result.response.get("result") if isinstance(result.response, dict) else None
    if not isinstance(identity, dict) or not isinstance(identity.get("id"), int):
        raise HTTPException(status_code=502, detail="Telegram returned an invalid bot identity")
    bot = TelegramBot(
        name=payload.name,
        token_encrypted=encrypt_credential(payload.token),
        telegram_user_id=identity["id"],
        username=str(identity.get("username") or "")[:120],
        first_name=str(identity.get("first_name") or "")[:160],
        is_active=True,
    )
    database.add(bot)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=409, detail="This Telegram bot is already connected") from None
    database.refresh(bot)
    return serialize_bot(database, bot)


@router.post("/bots/{bot_id}/verify")
def verify_bot(
    bot_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    bot = database.get(TelegramBot, bot_id)
    if bot is None:
        raise HTTPException(status_code=404, detail="Telegram bot not found")
    try:
        token = decrypt_credential(bot.token_encrypted)
    except RuntimeError:
        raise HTTPException(status_code=409, detail="The saved bot token could not be decrypted") from None
    result = telegram_api_request(database, token, "getMe", {})
    if not result.ok:
        raise telegram_api_error(result, fallback_status=422)
    identity = result.response.get("result") if isinstance(result.response, dict) else None
    if not isinstance(identity, dict) or identity.get("id") != bot.telegram_user_id:
        raise HTTPException(status_code=409, detail="The saved token no longer matches this Telegram bot")
    bot.username = str(identity.get("username") or "")[:120]
    bot.first_name = str(identity.get("first_name") or "")[:160]
    bot.is_active = True
    database.commit()
    return {"bot": serialize_bot(database, bot), "connection": telegram_result_dict(result)}


@router.delete("/bots/{bot_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_bot(
    bot_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> None:
    bot = database.get(TelegramBot, bot_id)
    if bot is None:
        raise HTTPException(status_code=404, detail="Telegram bot not found")
    database.delete(bot)
    database.commit()


def _chat_from_update(update: dict) -> dict | None:
    for update_type in (
        "message", "edited_message", "channel_post", "edited_channel_post",
        "business_message", "edited_business_message", "my_chat_member",
        "chat_member", "chat_join_request",
    ):
        event = update.get(update_type)
        if not isinstance(event, dict):
            continue
        chat = event.get("chat")
        if not isinstance(chat, dict) or chat.get("type") not in {"private", "group", "supergroup", "channel"}:
            continue
        chat_id = chat.get("id")
        if not isinstance(chat_id, (int, str)) or not str(chat_id):
            continue
        if update_type == "my_chat_member":
            new_member = event.get("new_chat_member")
            if isinstance(new_member, dict) and new_member.get("status") in {"left", "kicked"}:
                continue
        if chat["type"] == "private":
            display_name = " ".join(part for part in (
                str(chat.get("first_name") or "").strip(),
                str(chat.get("last_name") or "").strip(),
            ) if part)
            display_title = f"@{chat['username']}" if chat.get("username") else display_name
        else:
            display_title = str(chat.get("title") or (f"@{chat['username']}" if chat.get("username") else ""))
        return {
            "chat_id": str(chat_id),
            "chat_type": chat["type"],
            "title": (display_title or str(chat_id))[:160],
        }
    return None


@router.post("/bots/{bot_id}/discover-chats")
def discover_bot_chats(
    bot_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    bot = database.get(TelegramBot, bot_id)
    if bot is None or not bot.is_active:
        raise HTTPException(status_code=404, detail="Active Telegram bot not found")
    token = decrypt_credential(bot.token_encrypted)

    webhook_result = telegram_api_request(database, token, "getWebhookInfo", {})
    if not webhook_result.ok:
        raise telegram_api_error(webhook_result)
    webhook = webhook_result.response.get("result") if isinstance(webhook_result.response, dict) else None
    if isinstance(webhook, dict) and webhook.get("url"):
        raise HTTPException(
            status_code=409,
            detail="This bot has a Telegram webhook configured. Chat sync through polling is unavailable while the webhook is active.",
        )

    updates_result = telegram_api_request(database, token, "getUpdates", {"limit": 100, "timeout": 0})
    if not updates_result.ok:
        raise telegram_api_error(updates_result)
    update_payload = updates_result.response.get("result") if isinstance(updates_result.response, dict) else None
    if not isinstance(update_payload, list):
        raise HTTPException(status_code=502, detail="Telegram returned an invalid updates list")

    found: dict[str, dict] = {}
    for update in update_payload:
        if isinstance(update, dict):
            discovered = _chat_from_update(update)
            if discovered:
                found[discovered["chat_id"]] = discovered

    saved_chat_ids = set(database.scalars(
        select(TelegramChat.chat_id).where(TelegramChat.bot_id == bot.id)
    ).all())
    discovered_chats = [
        {**chat, "already_added": chat_id in saved_chat_ids}
        for chat_id, chat in found.items()
    ]
    return {
        "updates_scanned": len(update_payload),
        "chats_found": len(found),
        "chats": discovered_chats,
        "total_chats": len(saved_chat_ids),
    }
