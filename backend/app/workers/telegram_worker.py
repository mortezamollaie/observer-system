"""Deliver queued Telegram notifications through healthy Observer VPN nodes."""

from __future__ import annotations

import logging
import time
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.core.crypto import decrypt_credential
from app.db.models.deployments import AutoDeploymentDelivery
from app.db.models.telegram import TelegramBot, TelegramChat, TelegramDelivery, TelegramNotificationRoute
from app.db.session import SessionLocal
from app.services.telegram.api import telegram_api_request

logger = logging.getLogger("observer.telegram_worker")
POLL_INTERVAL_SECONDS = 0.5
MAX_ATTEMPTS = 5
RETRY_DELAYS_SECONDS = (5, 30, 120, 600, 1800)


def _delivery_destination_is_approved(database, delivery: TelegramDelivery) -> bool:
    """Require a saved chat and a still-active route that selected its bot."""
    if not delivery.chat_record_id:
        return False
    chat = database.scalar(
        select(TelegramChat)
        .where(TelegramChat.id == delivery.chat_record_id)
        .with_for_update()
    )
    if chat is None or not chat.is_allowed or chat.bot_id != delivery.bot_id or chat.chat_id != delivery.chat_id:
        return False

    if delivery.source_type == "deployment":
        source = database.get(AutoDeploymentDelivery, delivery.source_id) if delivery.source_id else None
        if source is None:
            return False
        target_type, target_id = "deployment", source.project_id
    elif delivery.source_type == "command":
        parts = delivery.event_key.split(":")
        if len(parts) < 5 or parts[0] != "command-run" or parts[2] != "category":
            return False
        try:
            target_id = int(parts[3])
        except ValueError:
            return False
        if parts[4] not in {"success", "failure"}:
            return False
        target_type = f"category_{parts[4]}"
    else:
        return False

    route = database.scalar(
        select(TelegramNotificationRoute)
        .where(
            TelegramNotificationRoute.target_type == target_type,
            TelegramNotificationRoute.target_id == target_id,
            TelegramNotificationRoute.bot_id == chat.bot_id,
        )
        .with_for_update()
    )
    return route is not None


def claim_next_delivery() -> int | None:
    """Atomically claim the oldest due delivery; SKIP LOCKED permits replicas."""
    now = datetime.now(timezone.utc)
    with SessionLocal.begin() as database:
        delivery = database.scalar(
            select(TelegramDelivery)
            .where(
                TelegramDelivery.status == "queued",
                TelegramDelivery.attempt_count < MAX_ATTEMPTS,
                TelegramDelivery.next_attempt_at <= now,
            )
            .order_by(TelegramDelivery.created_at, TelegramDelivery.id)
            .with_for_update(skip_locked=True)
            .limit(1)
        )
        if delivery is None:
            return None
        delivery.status = "sending"
        delivery.attempt_count += 1
        delivery.last_attempt_at = now
        return delivery.id


def _retry_after(result_response: dict | list | None) -> int | None:
    if not isinstance(result_response, dict):
        return None
    parameters = result_response.get("parameters")
    retry_after = parameters.get("retry_after") if isinstance(parameters, dict) else None
    if isinstance(retry_after, int) and 1 <= retry_after <= 86400:
        return retry_after
    return None


def deliver_once(delivery_id: int) -> None:
    with SessionLocal() as database:
        delivery = database.get(TelegramDelivery, delivery_id)
        bot = database.get(TelegramBot, delivery.bot_id) if delivery and delivery.bot_id else None
        if delivery is None:
            return
        if not _delivery_destination_is_approved(database, delivery):
            result = None
            error = "The destination chat is no longer allowed or selected for this notification route."
            retryable = False
        elif bot is None or not bot.is_active:
            result = None
            error = "The configured Telegram bot is no longer active."
            retryable = False
        else:
            try:
                token = decrypt_credential(bot.token_encrypted)
                result = telegram_api_request(
                    database,
                    token,
                    "sendMessage",
                    {"chat_id": delivery.chat_id, "text": delivery.message_text, "disable_web_page_preview": True},
                )
                error = result.error_message
                if result.delivery_uncertain:
                    error = f"{error} It may have been delivered, so it was not sent again."
                retryable = not result.delivery_uncertain and (
                    result.http_status is None
                    or result.http_status == 429
                    or result.http_status >= 500
                )
            except RuntimeError:
                result = None
                error = "The configured Telegram bot token could not be decrypted."
                retryable = False
            except Exception:
                logger.warning("Telegram request failed unexpectedly for delivery_id=%s", delivery_id)
                result = None
                error = "Telegram delivery could not be completed."
                retryable = True

        delivery.status = "sent" if result and result.ok else "failed"
        delivery.error_message = "" if result and result.ok else (error or "Telegram rejected the message.")[:1000]
        delivery.http_status = result.http_status if result else None
        delivery.telegram_response = result.response if result else None
        telegram_message = result.response.get("result") if result and isinstance(result.response, dict) else None
        delivery.telegram_message_id = telegram_message.get("message_id") if isinstance(telegram_message, dict) else None
        delivery.proxy_node_id = result.proxy_node_id if result else None
        delivery.proxy_node_name = result.proxy_node_name if result else ""
        delivery.proxy_latency_ms = result.proxy_latency_ms if result else None
        now = datetime.now(timezone.utc)
        delivery.attempt_history = list(delivery.attempt_history or []) + [{
            "attempt": delivery.attempt_count,
            "http_status": result.http_status if result else None,
            "response": result.response if result else None,
            "error_message": (error or "Telegram rejected the message.")[:1000] if not (result and result.ok) else "",
            "proxy_node_name": result.proxy_node_name if result else "",
            "proxy_latency_ms": result.proxy_latency_ms if result else None,
            "attempted_at": now.isoformat(),
        }]
        delivery.sent_at = now if result and result.ok else None
        if not result or not result.ok:
            if retryable and delivery.attempt_count < MAX_ATTEMPTS:
                suggested_delay = _retry_after(result.response) if result else None
                delay = suggested_delay or RETRY_DELAYS_SECONDS[min(delivery.attempt_count - 1, len(RETRY_DELAYS_SECONDS) - 1)]
                delivery.status = "queued"
                delivery.next_attempt_at = now + timedelta(seconds=delay)
            else:
                delivery.status = "failed"
                delivery.next_attempt_at = now
        else:
            delivery.next_attempt_at = now
        database.commit()


def recover_interrupted_deliveries() -> int:
    """Return requests interrupted by a worker restart to the retry queue."""
    now = datetime.now(timezone.utc)
    with SessionLocal.begin() as database:
        deliveries = database.scalars(
            select(TelegramDelivery).where(TelegramDelivery.status == "sending")
        ).all()
        for delivery in deliveries:
            delivery.status = "queued" if delivery.attempt_count < MAX_ATTEMPTS else "failed"
            delivery.next_attempt_at = now
            delivery.error_message = "Delivery interrupted while the Telegram worker was restarting."
            history = list(delivery.attempt_history or [])
            if not history or history[-1].get("attempt") != delivery.attempt_count:
                history.append({
                    "attempt": delivery.attempt_count,
                    "http_status": None,
                    "response": None,
                    "error_message": delivery.error_message,
                    "proxy_node_name": "",
                    "proxy_latency_ms": None,
                    "attempted_at": delivery.last_attempt_at.isoformat() if delivery.last_attempt_at else now.isoformat(),
                })
                delivery.attempt_history = history
        return len(deliveries)


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    recovered = recover_interrupted_deliveries()
    logger.info("Telegram delivery worker started; recovered=%s", recovered)
    while True:
        try:
            delivery_id = claim_next_delivery()
            if delivery_id is None:
                time.sleep(POLL_INTERVAL_SECONDS)
                continue
            deliver_once(delivery_id)
        except Exception:
            logger.exception("Telegram delivery worker iteration failed")
            time.sleep(2)


if __name__ == "__main__":
    main()
