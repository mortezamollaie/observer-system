"""Resolving the servers a command run targets and checking the initiating user's access."""

import paramiko

from app.core.crypto import decrypt_credential
from app.db.models.commands import ServerCommandProject, ServerCommandRun
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.services.access.servers import can_access_server
from app.services.servers.ssh import PinnedHostKeyPolicy, load_private_key, resolve_server_connection


def run_actor_is_authorized(database, run: ServerCommandRun, target_server_ids: list[int]) -> bool:
    if run.triggered_by_user_id is None:
        return True
    actor = database.get(User, run.triggered_by_user_id)
    project = database.get(ServerCommandProject, run.project_id)
    if not actor or not actor.is_active or not project or project.is_archived:
        return False
    for server_id in set(target_server_ids):
        server = database.get(MonitoredServer, server_id)
        if not server or server.is_archived or not server.is_active:
            return False
        if not can_access_server(actor, server, "operator", database):
            return False
    return True


def command_server_data(database, server_id: int) -> dict:
    server = database.get(MonitoredServer, server_id)
    if not server or server.is_archived or not server.is_active:
        raise LookupError("A target server is unavailable or inactive")
    connection = resolve_server_connection(server)
    if not connection["encrypted_key"]:
        raise LookupError(f"Configure an SSH private key for {server.name} before running commands")
    return {
        "id": server.id,
        "name": server.name,
        "address": server.address,
        "port": connection["port"],
        "username": connection["username"],
        "encrypted_key": connection["encrypted_key"],
        "fingerprint": server.ssh_host_key_fingerprint,
    }


def connect_command_server(server_data: dict) -> paramiko.SSHClient:
    private_key = load_private_key(decrypt_credential(server_data["encrypted_key"]))
    client = paramiko.SSHClient()
    host_key_policy = PinnedHostKeyPolicy(server_data["fingerprint"], require_initial_pin=True)
    client.set_missing_host_key_policy(host_key_policy)
    client.connect(
        hostname=server_data["address"],
        port=server_data["port"],
        username=server_data["username"],
        pkey=private_key,
        timeout=10,
        auth_timeout=10,
        banner_timeout=10,
        look_for_keys=False,
        allow_agent=False,
    )
    transport = client.get_transport()
    if not transport or not transport.is_active():
        client.close()
        raise paramiko.SSHException("SSH transport did not become active")
    return client
