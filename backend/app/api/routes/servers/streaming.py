"""Shared helpers for WebSocket endpoints: origin checks, cookie authentication, session locks and timeouts."""

import re
import threading
from urllib.parse import urlsplit

import jwt
from fastapi import HTTPException, WebSocket

from app.core.config import get_settings
from app.core.security import COOKIE_NAME, JWT_ALGORITHM
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.db.session import SessionLocal
from app.services.access.features import has_feature_access
from app.services.access.servers import require_server_access

DOCKER_CONTAINER_ID = re.compile(r"^[A-Fa-f0-9]{12,64}$")


TERMINAL_TIMEOUT_SECONDS = 1800


CONTAINER_LOG_TIMEOUT_SECONDS = 1800


CONTAINER_TERMINAL_TIMEOUT_SECONDS = 1800


ACCESS_RECHECK_INTERVAL_SECONDS = 5


terminal_locks: dict[int, threading.Lock] = {}


container_terminal_locks: dict[tuple[int, str], threading.Lock] = {}


terminal_locks_guard = threading.Lock()


def websocket_origin_matches_request(origin: str | None, host: str | None, scheme: str) -> bool:
    """Allow only same-origin browser sockets, independent of deployment hostname."""
    if not origin or not host:
        return False
    expected_scheme = "https" if scheme in {"wss", "https"} else "http" if scheme in {"ws", "http"} else ""
    if not expected_scheme:
        return False
    try:
        origin_url = urlsplit(origin)
        host_url = urlsplit(f"{expected_scheme}://{host}")
        if (
            origin_url.scheme != expected_scheme
            or not origin_url.hostname
            or not host_url.hostname
            or origin_url.username
            or origin_url.password
            or host_url.username
            or host_url.password
            or host_url.path
            or host_url.query
            or host_url.fragment
            or origin_url.path not in {"", "/"}
            or origin_url.query
            or origin_url.fragment
        ):
            return False
        origin_port = origin_url.port or (443 if expected_scheme == "https" else 80)
        host_port = host_url.port or (443 if expected_scheme == "https" else 80)
        return origin_url.hostname.casefold() == host_url.hostname.casefold() and origin_port == host_port
    except ValueError:
        return False


async def websocket_user(
    websocket: WebSocket,
    feature: str | None = None,
    resource_id: str | int | None = None,
) -> User | None:
    token = websocket.cookies.get(COOKIE_NAME)
    if not token:
        return None
    try:
        claims = jwt.decode(token, get_settings().secret_key, algorithms=[JWT_ALGORITHM])
        subject = claims.get("sub")
        token_version = claims.get("ver")
    except jwt.PyJWTError:
        return None
    if not subject or not str(subject).isdigit():
        return None
    with SessionLocal() as database:
        user = database.get(User, int(subject))
        if not user or not user.is_active or token_version != user.token_version:
            return None
        if not (user.is_admin if feature is None else has_feature_access(user, feature, resource_id)):
            return None
        return User(
            id=user.id,
            full_name=user.full_name,
            email=user.email,
            hashed_password=user.hashed_password,
            is_admin=user.is_admin,
            is_active=user.is_active,
            feature_permissions=user.feature_permissions or {},
            token_version=user.token_version,
        )


async def websocket_access_is_current(
    websocket: WebSocket,
    user_id: int,
    server_id: int,
    minimum_role: str,
    feature: str | None = None,
    resource_id: str | int | None = None,
    require_server_role: bool = False,
) -> bool:
    user = await websocket_user(websocket, feature, resource_id)
    if not user or user.id != user_id:
        return False
    with SessionLocal() as database:
        server = database.get(MonitoredServer, server_id)
        if not server or server.is_archived:
            return False
        if feature and has_feature_access(user, feature, resource_id) and not require_server_role:
            return True
        try:
            require_server_access(user, server, minimum_role, database)
        except HTTPException:
            return False
        return True
