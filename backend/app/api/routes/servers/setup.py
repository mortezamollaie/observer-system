"""Adding servers: connection tests, managed key setup and discarding unfinished setups."""

import base64
import ipaddress
from time import perf_counter

import paramiko
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.api.routes.servers.common import clean_tags, global_check_interval, logger, serialize_server
from app.core.clock import utc_now
from app.core.crypto import decrypt_credential, encrypt_credential
from app.core.security import hash_password
from app.db.models.servers import MonitoredServer, ServerGroup
from app.db.models.users import User
from app.schemas.servers import (
    ManagedServerCreate,
    ManagedServerCreateResponse,
    ServerCheckResponse,
    ServerConnectionTest,
    ServerCreate,
    ServerResponse,
    SSHPublicKeyResponse,
)
from app.services.servers.checks import check_server_connection, safe_check_error
from app.services.servers.ssh import PinnedHostKeyPolicy, load_private_key
from app.services.servers.ssh_keys import generate_ed25519_keypair

router = APIRouter(prefix="/api/v1/servers", tags=["servers"])


@router.post("/managed", response_model=ManagedServerCreateResponse, status_code=status.HTTP_201_CREATED)
def create_managed_server(
    payload: ManagedServerCreate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> ManagedServerCreateResponse:
    name = payload.name.strip()
    username = payload.ssh_username.strip()
    try:
        address = str(ipaddress.ip_address(payload.address.strip()))
    except ValueError:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Enter a valid IPv4 or IPv6 address") from None
    if not name or not username:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Server name and SSH username cannot be blank")

    private_key, public_key = generate_ed25519_keypair()
    server = MonitoredServer(
        name=name,
        address=address,
        description="",
        environment="",
        owner="",
        tags=[],
        group_id=None,
        ssh_username=username,
        ssh_port=payload.ssh_port,
        ssh_private_key_hash="",
        ssh_private_key_encrypted=encrypt_credential(private_key),
        ssh_check_interval_minutes=global_check_interval(database),
        is_active=True,
        is_archived=False,
        is_setup_pending=True,
    )
    database.add(server)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A server with this name already exists") from None
    database.refresh(server)

    # Check SSH authentication immediately. This path never runs a command on the remote host.
    try:
        check_result = check_server_connection(server.id, collect_metrics=False, require_host_key_pin=True)
        database.refresh(server)
    except Exception:
        logger.exception("Initial SSH verification failed for server_id=%s", server.id)
        checked_at = utc_now()
        check_result = {
            "id": server.id,
            "status": "failed",
            "error_message": "SSH verification could not be completed. Retry the connection check.",
            "latency_ms": None,
            "checked_at": checked_at,
            "host_key_fingerprint": server.ssh_host_key_fingerprint or None,
            "host_key_trusted": bool(server.ssh_host_key_fingerprint),
        }
        server.last_ssh_status = "failed"
        server.last_ssh_error = check_result["error_message"]
        server.last_ssh_checked_at = checked_at
        server.last_ssh_latency_ms = None
        database.commit()
        database.refresh(server)

    return ManagedServerCreateResponse(
        server=serialize_server(server),
        public_key=public_key,
        connection_check=ServerCheckResponse(**check_result),
    )


@router.post("", response_model=ServerResponse, status_code=status.HTTP_201_CREATED)
def create_server(
    payload: ServerCreate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> ServerResponse:
    name = payload.name.strip()
    address = payload.address.strip()
    if not name or not address:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Server name and address cannot be blank")
    group = database.get(ServerGroup, payload.group_id) if payload.group_id is not None else None
    if payload.group_id is not None and not group:
        raise HTTPException(status_code=404, detail="Server group not found")
    if not payload.ssh_private_key and not (group and group.ssh_private_key_encrypted):
        raise HTTPException(status_code=422, detail="Add a private key or choose a group with shared SSH credentials")
    server = MonitoredServer(
        name=name,
        address=address,
        description=payload.description.strip(),
        environment=payload.environment.strip(),
        owner=payload.owner.strip(),
        tags=clean_tags(payload.tags),
        group_id=payload.group_id,
        ssh_username=payload.ssh_username.strip(),
        ssh_port=payload.ssh_port,
        ssh_private_key_hash=hash_password(payload.ssh_private_key) if payload.ssh_private_key else "",
        ssh_private_key_encrypted=encrypt_credential(payload.ssh_private_key) if payload.ssh_private_key else "",
        ssh_check_interval_minutes=global_check_interval(database),
        is_active=payload.is_active,
        is_archived=False,
    )
    database.add(server)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A server with this name already exists") from None
    database.refresh(server)
    return serialize_server(server)


@router.post("/test-connection")
def test_server_connection(
    payload: ServerConnectionTest,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    """Verify SSH authentication without saving credentials or running a command."""
    server = database.get(MonitoredServer, payload.server_id) if payload.server_id else None
    if payload.server_id and not server:
        raise HTTPException(status_code=404, detail="Server not found")
    if server and payload.address and payload.address.strip() != server.address:
        raise HTTPException(status_code=422, detail="The address of a saved server cannot be overridden")

    address = (server.address if server else payload.address or "").strip()
    if not address:
        raise HTTPException(status_code=422, detail="Enter a server address first")

    group_id = payload.group_id if payload.group_id is not None else (server.group_id if server else None)
    group = database.get(ServerGroup, group_id) if group_id is not None else None
    if group_id is not None and not group:
        raise HTTPException(status_code=404, detail="Server group not found")

    if group and group.ssh_private_key_encrypted:
        private_key = decrypt_credential(group.ssh_private_key_encrypted)
        username = group.ssh_username or payload.ssh_username or (server.ssh_username if server else "root")
        port = group.ssh_port or payload.ssh_port or (server.ssh_port if server else 22)
    elif payload.ssh_private_key:
        private_key = payload.ssh_private_key
        username = payload.ssh_username or (server.ssh_username if server else "root")
        port = payload.ssh_port or (server.ssh_port if server else 22)
    elif server and server.ssh_private_key_encrypted:
        private_key = decrypt_credential(server.ssh_private_key_encrypted)
        username = payload.ssh_username or server.ssh_username
        port = payload.ssh_port or server.ssh_port
    else:
        raise HTTPException(status_code=422, detail="Provide an SSH private key or choose a group with shared SSH credentials")

    # This endpoint only probes SSH authentication and reports a fingerprint; it does not save it or run a command.
    policy = PinnedHostKeyPolicy(server.ssh_host_key_fingerprint if server else "", require_initial_pin=False)
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(policy)
    started = perf_counter()
    try:
        client.connect(
            hostname=address,
            port=int(port),
            username=username,
            pkey=load_private_key(private_key),
            timeout=10,
            auth_timeout=10,
            banner_timeout=10,
            look_for_keys=False,
            allow_agent=False,
        )
        transport = client.get_transport()
        if not transport or not transport.is_active():
            raise paramiko.SSHException("SSH transport did not become active")
        return {
            "success": True,
            "message": "SSH authentication succeeded. No command was run and nothing was saved.",
            "latency_ms": round((perf_counter() - started) * 1000),
            "host_key_fingerprint": policy.observed_fingerprint or (server.ssh_host_key_fingerprint if server else None),
        }
    except Exception as error:
        return {
            "success": False,
            "message": safe_check_error(error),
            "latency_ms": None,
            "host_key_fingerprint": None,
        }
    finally:
        client.close()


@router.get("/{server_id}/ssh-public-key", response_model=SSHPublicKeyResponse)
def get_server_ssh_public_key(
    server_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> SSHPublicKeyResponse:
    server = database.get(MonitoredServer, server_id)
    if not server:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")
    if not server.ssh_private_key_encrypted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="An SSH key has not been configured for this server")
    try:
        private_key = load_private_key(decrypt_credential(server.ssh_private_key_encrypted))
        public_key = f"{private_key.get_name()} {base64.b64encode(private_key.asbytes()).decode('ascii')}"
    except Exception:
        logger.exception("Could not derive SSH public key for server_id=%s", server.id)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="The SSH public key is unavailable") from None
    return SSHPublicKeyResponse(public_key=public_key)


@router.delete("/{server_id}/setup")
def discard_server_setup(
    server_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, bool]:
    server = database.get(MonitoredServer, server_id)
    if not server:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")
    if not server.is_setup_pending:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A connected server setup cannot be discarded")
    database.delete(server)
    database.commit()
    return {"deleted": True}
