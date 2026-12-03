"""Telegram Bot API requests and durable notification enqueue helpers.

Every network request uses a fresh, healthy Observer VPN node through a
short-lived local sing-box mixed proxy. There is deliberately no direct path."""

import http.client
import json
import os
import socket
import ssl
import subprocess
import tempfile
import time
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.crypto import decrypt_credential
from app.db.models.telegram import TelegramBot, TelegramChat, TelegramDelivery, TelegramNotificationRoute
from app.db.models.vpn import VpnNode

PROXY_FRESHNESS_SECONDS = 20


TELEGRAM_API_TIMEOUT_SECONDS = 10


MAX_API_RESPONSE_BYTES = 1_000_000


@dataclass
class TelegramApiResult:
    response: dict | list | None
    http_status: int | None
    error_message: str
    proxy_node_id: int | None = None
    proxy_node_name: str = ""
    proxy_latency_ms: int | None = None
    # The request reached Telegram but no answer came back, so it may have been applied.
    delivery_uncertain: bool = False

    @property
    def ok(self) -> bool:
        return (
            self.http_status is not None
            and 200 <= self.http_status < 300
            and isinstance(self.response, dict)
            and self.response.get("ok") is True
        )


def _response_payload(raw: bytes) -> dict | list | None:
    text_value = raw.decode("utf-8", errors="replace")
    try:
        decoded = json.loads(text_value)
    except (json.JSONDecodeError, TypeError):
        return {"raw": text_value[:4000]}
    return decoded if isinstance(decoded, (dict, list)) else {"raw": text_value[:4000]}


def _healthy_nodes(database: Session) -> list[VpnNode]:
    cutoff = datetime.now(timezone.utc) - timedelta(seconds=PROXY_FRESHNESS_SECONDS)
    return list(database.scalars(
        select(VpnNode)
        .where(
            VpnNode.status == "online",
            VpnNode.latency_ms.is_not(None),
            VpnNode.last_checked_at >= cutoff,
        )
        .order_by(VpnNode.latency_ms, VpnNode.id)
    ).all())


def _free_loopback_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as candidate:
        candidate.bind(("127.0.0.1", 0))
        return int(candidate.getsockname()[1])


def post_through_proxy(
    proxy_port: int, host: str, path: str, body: bytes,
) -> tuple[int | None, dict | list | None, str, bool]:
    """POST over HTTPS through a local CONNECT proxy and report whether a failure left the request in doubt.

    A failure while connecting means nothing reached the host. Once the tunnel and TLS
    are up, the request may have been applied even when no answer arrives, which the
    last value reports so callers do not repeat a non-idempotent call.
    """
    connection = http.client.HTTPSConnection(
        "127.0.0.1", proxy_port, timeout=TELEGRAM_API_TIMEOUT_SECONDS, context=ssl.create_default_context(),
    )
    connection.set_tunnel(host, 443)
    try:
        try:
            connection.connect()
        except (OSError, http.client.HTTPException):
            return None, None, "The selected VPN proxy could not reach Telegram.", False
        try:
            connection.request(
                "POST", path, body=body,
                headers={"Content-Type": "application/json", "Accept": "application/json"},
            )
            response = connection.getresponse()
            return int(response.status), _response_payload(response.read(MAX_API_RESPONSE_BYTES + 1)), "", False
        except (OSError, http.client.HTTPException):
            # Exceptions are not included in the message because the path contains the bot token.
            return None, None, "Telegram did not answer after the request was sent.", True
    finally:
        connection.close()


def _request_through_node(
    node: VpnNode, outbound_json: str, token: str, method: str, payload: dict,
) -> tuple[int | None, dict | list | None, str, bool]:
    try:
        outbound = json.loads(outbound_json)
        if not isinstance(outbound, dict) or not outbound.get("type"):
            return None, None, "The selected VPN configuration is invalid.", False
    except (json.JSONDecodeError, TypeError):
        return None, None, "The selected VPN configuration is invalid.", False

    port = _free_loopback_port()
    config = {
        "log": {"level": "error"},
        "inbounds": [{
            "type": "mixed",
            "tag": "telegram-local-proxy",
            "listen": "127.0.0.1",
            "listen_port": port,
        }],
        "outbounds": [{**outbound, "tag": "telegram-egress"}],
        "route": {"final": "telegram-egress"},
    }
    file_descriptor, config_path = tempfile.mkstemp(prefix="observer-telegram-", suffix=".json", dir="/tmp")
    process: subprocess.Popen | None = None
    try:
        os.fchmod(file_descriptor, 0o600)
        with os.fdopen(file_descriptor, "w", encoding="utf-8") as config_file:
            json.dump(config, config_file, separators=(",", ":"), sort_keys=True)

        checked = subprocess.run(
            ["sing-box", "check", "-c", config_path],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=10,
            check=False,
        )
        if checked.returncode != 0:
            return None, None, "sing-box rejected the selected VPN configuration.", False

        process = subprocess.Popen(
            ["sing-box", "run", "-c", config_path],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            close_fds=True,
        )
        listener_ready = False
        for _ in range(40):
            if process.poll() is not None:
                break
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                    listener_ready = True
                    break
            except OSError:
                time.sleep(0.1)
        if not listener_ready:
            return None, None, "The selected VPN proxy could not be started.", False

        if urllib.request.proxy_bypass("api.telegram.org"):
            return None, None, "Telegram is excluded from the configured VPN proxy route.", False
        return post_through_proxy(
            port, "api.telegram.org", f"/bot{token}/{method}",
            json.dumps(payload, separators=(",", ":")).encode("utf-8"),
        )
    except (OSError, subprocess.TimeoutExpired):
        return None, None, "The selected VPN proxy could not be started.", False
    finally:
        if process and process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=2)
        try:
            os.unlink(config_path)
        except FileNotFoundError:
            pass


def telegram_api_request(database: Session, token: str, method: str, payload: dict) -> TelegramApiResult:
    """Call one allowlisted Bot API method over the best recently healthy VPN node."""
    if method not in {"getMe", "getChat", "getChatMember", "getUpdates", "getWebhookInfo", "sendMessage"}:
        return TelegramApiResult(None, None, "This Telegram API method is not available.")
    if urllib.request.proxy_bypass("api.telegram.org"):
        return TelegramApiResult(None, None, "Telegram is excluded from the configured VPN proxy route.")

    nodes = _healthy_nodes(database)
    if not nodes:
        return TelegramApiResult(None, None, "No recently healthy VPN connection is available.")

    last_error = "No healthy VPN connection could reach Telegram."
    for node in nodes[:3]:
        try:
            outbound_json = decrypt_credential(node.outbound_json_encrypted)
        except RuntimeError:
            last_error = "The selected VPN configuration could not be decrypted."
            continue
        http_status, response, error_message, uncertain = _request_through_node(node, outbound_json, token, method, payload)
        if uncertain and method == "sendMessage":
            # Trying another node could post the message twice.
            return TelegramApiResult(
                None, None, error_message, proxy_node_id=node.id, proxy_node_name=node.name,
                proxy_latency_ms=node.latency_ms, delivery_uncertain=True,
            )
        if http_status is not None:
            description = ""
            if isinstance(response, dict) and response.get("ok") is not True:
                description = response.get("description") if isinstance(response.get("description"), str) else ""
            return TelegramApiResult(
                response=response,
                http_status=http_status,
                error_message=(description or "Telegram rejected the request.") if not (
                    200 <= http_status < 300 and isinstance(response, dict) and response.get("ok") is True
                ) else "",
                proxy_node_id=node.id,
                proxy_node_name=node.name,
                proxy_latency_ms=node.latency_ms,
            )
        last_error = error_message or last_error
    return TelegramApiResult(None, None, last_error)


def enqueue_telegram_notification(
    database: Session,
    *,
    target_type: str,
    target_id: int,
    event_key: str,
    source_type: str,
    source_id: int | None,
    source_name: str,
    message_text: str,
) -> TelegramDelivery | None:
    """Snapshot every approved chat belonging to bots selected by this route."""
    bot_ids = database.scalars(select(TelegramNotificationRoute.bot_id).where(
        TelegramNotificationRoute.target_type == target_type,
        TelegramNotificationRoute.target_id == target_id,
    ).order_by(TelegramNotificationRoute.bot_id)).all()
    if not bot_ids:
        return None
    bots = database.scalars(select(TelegramBot).where(
        TelegramBot.id.in_(bot_ids),
        TelegramBot.is_active.is_(True),
    )).all()
    bots_by_id = {bot.id: bot for bot in bots}
    chats = database.scalars(select(TelegramChat).where(
        TelegramChat.bot_id.in_(bots_by_id.keys()),
        TelegramChat.is_allowed.is_(True),
    ).order_by(TelegramChat.bot_id, TelegramChat.id)).all() if bots_by_id else []
    created_deliveries: list[TelegramDelivery] = []
    for chat in chats:
        bot = bots_by_id.get(chat.bot_id)
        if bot is None:
            continue
        recipient_event_key = f"{event_key[:130]}:bot:{bot.id}:chat:{chat.id}"[:180]
        existing = database.scalar(select(TelegramDelivery.id).where(
            TelegramDelivery.event_key == recipient_event_key
        ))
        if existing is not None:
            continue
        display_chat = chat.label or chat.title or chat.chat_id
        delivery = TelegramDelivery(
            event_key=recipient_event_key,
            source_type=source_type[:24],
            source_id=source_id,
            source_name=source_name[:200],
            bot_id=bot.id,
            bot_name=bot.name,
            chat_record_id=chat.id,
            chat_id=chat.chat_id,
            chat_name=display_chat[:160],
            message_text=message_text[:4096],
            status="queued",
        )
        database.add(delivery)
        created_deliveries.append(delivery)
    return created_deliveries[0] if created_deliveries else None
