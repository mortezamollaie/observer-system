"""Interactive shell inside an environment's application container."""

import asyncio
import json
import re
import shlex
import threading
from urllib.parse import urlsplit

import jwt
import paramiko
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from app.core.config import get_settings
from app.core.crypto import decrypt_credential
from app.core.security import COOKIE_NAME, JWT_ALGORITHM
from app.db.models.project_pools import ProjectPoolEnvironment, ProjectPoolProfile
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.db.session import SessionLocal
from app.services.project_pools.environment_remote import add_event
from app.services.servers.ssh import PinnedHostKeyPolicy, load_private_key, resolve_server_connection

router = APIRouter(prefix="/api/v1/project-pools", tags=["project-pools"])


_environment_terminal_locks: dict[int, threading.Lock] = {}


_environment_terminal_locks_guard = threading.Lock()


_ENVIRONMENT_TERMINAL_SECONDS = 1800


_ENVIRONMENT_ACCESS_CHECK_SECONDS = 5


def _terminal_identity(websocket: WebSocket) -> tuple[int, bool] | None:
    token = websocket.cookies.get(COOKIE_NAME)
    if not token:
        return None
    try:
        claims = jwt.decode(token, get_settings().secret_key, algorithms=[JWT_ALGORITHM])
        user_id = int(claims.get("sub", ""))
        token_version = claims.get("ver")
    except (jwt.PyJWTError, TypeError, ValueError):
        return None
    with SessionLocal() as database:
        user = database.get(User, user_id)
        if not user or not user.is_active or user.token_version != token_version:
            return None
        return user.id, bool(user.is_admin)


def _environment_terminal_access(user_id: int, environment_id: int) -> bool:
    with SessionLocal() as database:
        user = database.get(User, user_id)
        environment = database.get(ProjectPoolEnvironment, environment_id)
        if not user or not user.is_active or not environment or environment.status != "ready":
            return False
        if user.is_admin:
            return True
        if environment.owner_user_id != user_id:
            return False
        profile = database.scalar(select(ProjectPoolProfile).where(
            ProjectPoolProfile.project_id == environment.project_id
        ))
        return bool(profile and user_id in (profile.allowed_user_ids or []))


def _record_terminal_event(environment_id: int, user_id: int, action: str) -> None:
    with SessionLocal.begin() as database:
        environment = database.get(ProjectPoolEnvironment, environment_id)
        if environment:
            add_event(database, environment, "terminal", "completed", action, user_id)


@router.websocket("/environments/{environment_id}/terminal")
async def environment_terminal(websocket: WebSocket, environment_id: int) -> None:
    origin = websocket.headers.get("origin")
    host = (websocket.headers.get("host") or "").lower()
    scheme = websocket.headers.get("x-forwarded-proto", "").split(",", 1)[0].strip().lower()
    scheme = scheme or websocket.url.scheme
    expected_scheme = "https" if scheme in {"https", "wss"} else "http" if scheme in {"http", "ws"} else ""
    try:
        parsed_origin = urlsplit(origin or "")
        valid_origin = bool(expected_scheme and parsed_origin.scheme == expected_scheme and parsed_origin.netloc.lower() == host)
    except ValueError:
        valid_origin = False
    if not valid_origin:
        await websocket.close(code=4408)
        return
    identity = _terminal_identity(websocket)
    if not identity:
        await websocket.close(code=4401)
        return
    user_id, is_admin = identity
    with SessionLocal() as database:
        environment = database.get(ProjectPoolEnvironment, environment_id)
        if not environment or environment.status != "ready" or not environment.app_container_name:
            await websocket.close(code=4404)
            return
        profile = database.scalar(select(ProjectPoolProfile).where(
            ProjectPoolProfile.project_id == environment.project_id
        ))
        if not is_admin and (
            environment.owner_user_id != user_id
            or not profile
            or user_id not in (profile.allowed_user_ids or [])
        ):
            await websocket.close(code=4403)
            return
        server = database.get(MonitoredServer, environment.server_id)
        if not server or server.is_archived:
            await websocket.close(code=4404)
            return
        server_data = {
            "address": server.address,
            "fingerprint": server.ssh_host_key_fingerprint,
            "connection": resolve_server_connection(server),
            "container": environment.app_container_name,
        }
    if not re.fullmatch(r"observer-app-[a-f0-9]{12}", server_data["container"]):
        await websocket.close(code=4404)
        return
    with _environment_terminal_locks_guard:
        lock = _environment_terminal_locks.setdefault(environment_id, threading.Lock())
    if not lock.acquire(blocking=False):
        await websocket.close(code=4409)
        return

    await websocket.accept()
    client = channel = None
    terminal_status = "failed"
    started = False
    try:
        connection = server_data["connection"]
        if not connection["encrypted_key"] or not server_data["fingerprint"]:
            raise RuntimeError("Server SSH key or pinned host key is missing.")
        client = paramiko.SSHClient()
        client.set_missing_host_key_policy(PinnedHostKeyPolicy(server_data["fingerprint"], require_initial_pin=True))
        client.connect(
            hostname=server_data["address"], port=int(connection["port"]), username=str(connection["username"]),
            pkey=load_private_key(decrypt_credential(str(connection["encrypted_key"]))),
            timeout=12, auth_timeout=12, banner_timeout=12, look_for_keys=False, allow_agent=False,
        )
        container = shlex.quote(server_data["container"])
        lookup = f"""set -eu
running=$(docker inspect --type container --format '{{{{.State.Running}}}}' {container})
[ "$running" = true ] || {{ echo 'The environment container is not running.' >&2; exit 2; }}
docker inspect --type container --format '{{{{.Id}}}}' {container}
"""
        stdin, stdout, stderr = client.exec_command("sh -s", timeout=20)
        stdin.write(lookup)
        stdin.flush()
        stdin.channel.shutdown_write()
        container_id = stdout.read(256).decode("utf-8", errors="replace").strip()
        error = stderr.read(2048).decode("utf-8", errors="replace").strip()
        if stdout.channel.recv_exit_status() != 0 or not re.fullmatch(r"[a-fA-F0-9]{12,64}", container_id):
            raise RuntimeError(error or "The running environment container could not be found.")
        _, shell, _ = client.exec_command(f"docker exec -it {container_id} sh", timeout=15, get_pty=True)
        channel = shell.channel
        channel.settimeout(0.05)
        _record_terminal_event(environment_id, user_id, "Interactive environment shell opened; terminal contents are not stored.")
        started = True
        await websocket.send_json({"type": "ready"})
        started_at = asyncio.get_running_loop().time()
        next_access_check = 0.0
        while asyncio.get_running_loop().time() - started_at < _ENVIRONMENT_TERMINAL_SECONDS:
            now = asyncio.get_running_loop().time()
            if now >= next_access_check:
                current_identity = _terminal_identity(websocket)
                if not current_identity or current_identity[0] != user_id or not _environment_terminal_access(user_id, environment_id):
                    terminal_status = "access_revoked"
                    await websocket.send_json({"type": "error", "message": "Environment access was revoked; the session has been closed."})
                    break
                next_access_check = now + _ENVIRONMENT_ACCESS_CHECK_SECONDS
            while channel.recv_ready():
                await websocket.send_json({"type": "output", "data": channel.recv(8192).decode("utf-8", errors="replace")})
            try:
                message = await asyncio.wait_for(websocket.receive_text(), timeout=0.05)
            except asyncio.TimeoutError:
                transport = client.get_transport()
                if not transport or not transport.is_active():
                    terminal_status = "disconnected"
                    break
                continue
            except WebSocketDisconnect:
                terminal_status = "closed"
                break
            try:
                event = json.loads(message)
            except json.JSONDecodeError:
                continue
            if not isinstance(event, dict):
                continue
            if event.get("type") == "resize":
                try:
                    channel.resize_pty(width=min(max(int(event.get("cols", 120)), 20), 300),
                                       height=min(max(int(event.get("rows", 36)), 5), 120))
                except (TypeError, ValueError, paramiko.SSHException):
                    pass
            elif event.get("type") == "input":
                data = event.get("data", "")
                if isinstance(data, str) and len(data) <= 4096:
                    channel.sendall(data.encode("utf-8"))
        else:
            terminal_status = "timed_out"
            await websocket.send_json({"type": "ended", "message": "Terminal session closed after 30 minutes."})
    except WebSocketDisconnect:
        terminal_status = "closed"
    except Exception:
        terminal_status = "failed"
        try:
            await websocket.send_json({"type": "error", "message": "Could not open the environment shell. Check SSH access and the environment container state."})
        except Exception:
            pass
    finally:
        if channel:
            channel.close()
        if client:
            client.close()
        if started:
            try:
                _record_terminal_event(environment_id, user_id, f"Interactive environment shell closed ({terminal_status}).")
            except Exception:
                pass
        lock.release()
        try:
            await websocket.close()
        except Exception:
            pass
