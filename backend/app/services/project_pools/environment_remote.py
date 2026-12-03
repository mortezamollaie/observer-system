"""SSH helpers, resource names, stages and events shared by environment operations."""

import re

import paramiko

from app.core.crypto import decrypt_credential
from app.db.models.project_pools import ProjectPoolEnvironment, ProjectPoolEnvironmentEvent
from app.db.session import SessionLocal
from app.services.servers.ssh import PinnedHostKeyPolicy, load_private_key, resolve_server_connection


def add_event(database, environment, event_type, status, message, actor_user_id=None):
    database.add(ProjectPoolEnvironmentEvent(
        environment_id=environment.id, actor_user_id=actor_user_id,
        event_type=event_type, status=status, message=str(message)[:2000],
    ))


def connect_environment_server(server):
    connection = resolve_server_connection(server)
    if not connection["encrypted_key"]:
        raise RuntimeError("Configure an SSH key for this server before creating an environment.")
    if not server.ssh_host_key_fingerprint:
        raise RuntimeError("Verify and pin this server's SSH host key before creating an environment.")
    private_key = load_private_key(decrypt_credential(str(connection["encrypted_key"])))
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(PinnedHostKeyPolicy(server.ssh_host_key_fingerprint, require_initial_pin=True))
    client.connect(
        hostname=server.address, port=int(connection["port"]), username=str(connection["username"]),
        pkey=private_key, timeout=12, auth_timeout=12, banner_timeout=12,
        look_for_keys=False, allow_agent=False,
    )
    if not client.get_transport() or not client.get_transport().is_active():
        client.close()
        raise RuntimeError("SSH connection did not become active.")
    return client


def run_environment_script(client, script, timeout=60, merge_stderr=False):
    stdin, stdout, stderr = client.exec_command("sh -s 2>&1" if merge_stderr else "sh -s", timeout=timeout)
    stdin.write(script)
    stdin.flush()
    stdin.channel.shutdown_write()
    out = stdout.read(2_000_000).decode("utf-8", errors="replace")
    err = stderr.read(256_000).decode("utf-8", errors="replace")
    code = stdout.channel.recv_exit_status()
    if code:
        raise RuntimeError((err or out or f"Remote command exited with status {code}.").strip()[-1600:])
    return out.strip()


def environment_resource_names(environment):
    suffix = re.sub(r"[^a-f0-9]", "", environment.public_id.lower())[:12]
    root = f"/var/tmp/observer-environments/{environment.public_id}"
    return {
        "app": f"observer-app-{suffix}", "db": f"observer-db-{suffix}",
        "network": f"observer-net-{suffix}", "volume": f"observer-db-data-{suffix}",
        "image": f"observer-env-{suffix}:latest",
        "workspace": root + "/workspace", "root": root,
    }


class EnvironmentDeleteRequested(RuntimeError):
    """Raised at a stage boundary when cleanup was requested while provisioning ran."""


def set_environment_stage(environment_id, status, message):
    with SessionLocal.begin() as database:
        environment = database.get(ProjectPoolEnvironment, environment_id)
        if environment and environment.operation == "delete":
            raise EnvironmentDeleteRequested("Cleanup was requested while the environment was being provisioned.")
        if environment:
            environment.status = status
            if status not in {"failed", "cleanup_failed"}:
                environment.last_error = ""
            add_event(database, environment, "lifecycle", status, message)
