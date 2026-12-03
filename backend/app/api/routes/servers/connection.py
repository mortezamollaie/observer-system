"""SSH connection settings, on-demand checks, Docker access and host key trust."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.api.routes.servers.common import global_check_interval, serialize_server
from app.core.crypto import encrypt_credential
from app.core.security import hash_password
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.servers import (
    ServerCheckResponse,
    ServerConnectionUpdate,
    ServerDockerAccessResponse,
    ServerHostKeyTrust,
    ServerResponse,
)
from app.services.servers.checks import ServerCheckResult, check_server_connection
from app.services.servers.containers import invalidate_server_container_snapshot
from app.services.servers.docker_access import DockerAccessResult, check_server_docker_access

router = APIRouter(prefix="/api/v1/servers", tags=["servers"])


@router.patch("/{server_id}/connection", response_model=ServerResponse)
def update_server_connection(
    server_id: int,
    payload: ServerConnectionUpdate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> ServerResponse:
    server = database.get(MonitoredServer, server_id)
    if not server:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")
    server.ssh_username = payload.ssh_username.strip()
    server.ssh_port = payload.ssh_port
    server.ssh_private_key_hash = hash_password(payload.ssh_private_key)
    server.ssh_private_key_encrypted = encrypt_credential(payload.ssh_private_key)
    server.docker_access_status = "unknown"
    server.ssh_sudo_available = None
    server.docker_access_checked_at = None
    invalidate_server_container_snapshot(database, server)
    server.ssh_check_interval_minutes = global_check_interval(database)
    database.commit()
    database.refresh(server)
    return serialize_server(server)


@router.post("/{server_id}/check", response_model=ServerCheckResponse)
def check_server(
    server_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> ServerCheckResponse:
    server = database.get(MonitoredServer, server_id)
    if not server:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")
    try:
        result: ServerCheckResult = check_server_connection(
            server_id,
            sample_source="manual",
            require_host_key_pin=(server.host_key_verification_pending or not server.ssh_host_key_fingerprint),
        )
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error
    return ServerCheckResponse(**result)


@router.post("/{server_id}/docker-access-check", response_model=ServerDockerAccessResponse)
def check_server_docker_permissions(
    server_id: int,
    _: User = Depends(require_admin),
) -> ServerDockerAccessResponse:
    """Check whether the configured SSH account can list Docker containers."""
    try:
        result: DockerAccessResult = check_server_docker_access(server_id)
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error
    return ServerDockerAccessResponse(**result)


@router.post("/{server_id}/verify-ssh", response_model=ServerCheckResponse)
def verify_server_ssh(
    server_id: int,
    _: User = Depends(require_admin),
) -> ServerCheckResponse:
    """Verify pinned SSH access and collect resources when the host key is trusted."""
    try:
        result = check_server_connection(
            server_id, collect_metrics=True, require_host_key_pin=True, sample_source="setup"
        )
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error
    return ServerCheckResponse(**result)


@router.post("/{server_id}/trust-host-key", response_model=ServerCheckResponse)
def trust_server_host_key(
    server_id: int,
    payload: ServerHostKeyTrust,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> ServerCheckResponse:
    """Pin the verified host key, retry SSH, and collect the first resource sample."""
    server = database.get(MonitoredServer, server_id)
    if not server:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")
    if server.ssh_host_key_fingerprint != payload.fingerprint:
        invalidate_server_container_snapshot(database, server)
    server.ssh_host_key_fingerprint = payload.fingerprint
    server.docker_access_status = "unknown"
    server.ssh_sudo_available = None
    server.docker_access_checked_at = None
    database.commit()
    try:
        result = check_server_connection(
            server_id, collect_metrics=True, require_host_key_pin=True, sample_source="setup"
        )
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from error
    if result.get("host_key_trusted"):
        server.host_key_verification_pending = False
        database.commit()
    return ServerCheckResponse(**result)
