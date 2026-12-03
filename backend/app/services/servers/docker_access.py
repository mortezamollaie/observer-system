"""Checks whether the SSH user can run Docker directly or through sudo."""

import logging
from typing import TypedDict

import paramiko

from app.core.clock import utc_now
from app.core.crypto import decrypt_credential
from app.db.models.servers import MonitoredServer
from app.db.session import SessionLocal
from app.services.servers.ssh import PinnedHostKeyPolicy, load_private_key, resolve_server_connection

logger = logging.getLogger(__name__)


class DockerAccessResult(TypedDict):
    id: int
    docker_access_status: str
    sudo_available: bool | None
    checked_at: object | None


def _remote_command_succeeded(client: paramiko.SSHClient, command: str) -> bool:
    _, stdout, _ = client.exec_command(command, timeout=10)
    return stdout.channel.recv_exit_status() == 0


def check_server_docker_access(server_id: int) -> DockerAccessResult:
    """Check Docker and passwordless sudo access without returning container data."""
    with SessionLocal() as database:
        server = database.get(MonitoredServer, server_id)
        if not server:
            raise ValueError("Server not found")

        connection = resolve_server_connection(server)
        checked_at = utc_now()
        sudo_available: bool | None = None
        docker_access_status = "ssh-unavailable"
        policy = PinnedHostKeyPolicy(server.ssh_host_key_fingerprint, require_initial_pin=True)
        client = paramiko.SSHClient()
        client.set_missing_host_key_policy(policy)

        if connection["encrypted_key"]:
            try:
                client.connect(
                    hostname=server.address,
                    port=int(connection["port"]),
                    username=str(connection["username"]),
                    pkey=load_private_key(decrypt_credential(str(connection["encrypted_key"]))),
                    timeout=10,
                    auth_timeout=10,
                    banner_timeout=10,
                    look_for_keys=False,
                    allow_agent=False,
                )
                transport = client.get_transport()
                if not transport or not transport.is_active():
                    raise RuntimeError("SSH transport did not become active")

                sudo_available = _remote_command_succeeded(client, "sudo -n -l >/dev/null 2>&1")
                direct_docker_access = _remote_command_succeeded(client, "docker ps -q >/dev/null 2>&1")
                sudo_docker_access = False
                if not direct_docker_access:
                    sudo_docker_access = _remote_command_succeeded(
                        client, "sudo -n docker ps -q >/dev/null 2>&1"
                    )

                if direct_docker_access:
                    docker_access_status = "direct"
                elif sudo_docker_access:
                    docker_access_status = "sudo"
                    sudo_available = True
                else:
                    docker_access_status = "unavailable"
            except Exception as error:
                if policy.observed_fingerprint and not server.ssh_host_key_fingerprint:
                    docker_access_status = "unverified"
                    checked_at = None
                else:
                    docker_access_status = "ssh-failed"
                    logger.warning(
                        "Docker access check failed for server_id=%s (%s)",
                        server.id,
                        type(error).__name__,
                    )
            finally:
                client.close()

        server.docker_access_status = docker_access_status
        server.ssh_sudo_available = sudo_available
        server.docker_access_checked_at = checked_at
        database.commit()
        return {
            "id": server.id,
            "docker_access_status": server.docker_access_status,
            "sudo_available": server.ssh_sudo_available,
            "checked_at": server.docker_access_checked_at,
        }
