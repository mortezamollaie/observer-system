"""SSH helpers and path rules shared by project build-folder operations."""

import posixpath
import re

import paramiko

from app.core.crypto import decrypt_credential
from app.db.models.project_pools import ProjectPoolBuildFolder
from app.db.models.servers import MonitoredServer
from app.services.servers.remote_shell import time_limited_command
from app.services.servers.ssh import PinnedHostKeyPolicy, load_private_key, resolve_server_connection

FOLDER_MARKER = ".observer-project-pool-folder"


PROJECT_NAME_PATTERN = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")


def validate_build_root(value: str) -> str:
    root = value.strip()
    if not root.startswith("/") or any(char in root for char in ("\x00", "\n", "\r")) or ".." in root.split("/"):
        raise ValueError("Configure a valid absolute build location for this server.")
    root = posixpath.normpath(root)
    if root == "/":
        raise ValueError("The server build location cannot be the filesystem root.")
    return root


def connect_build_server(server: MonitoredServer) -> paramiko.SSHClient:
    connection = resolve_server_connection(server)
    if not connection["encrypted_key"]:
        raise RuntimeError("Configure an SSH key for this server before creating a build folder.")
    if not server.ssh_host_key_fingerprint:
        raise RuntimeError("Verify and pin this server's SSH host key before creating a build folder.")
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


def run_build_script(
    client: paramiko.SSHClient,
    script: str,
    timeout: int = 60,
    strip_output: bool = True,
    merge_stderr: bool = False,
    time_limit: int | None = None,
) -> str:
    """Run a script through `sh -s`; `time_limit` also makes the server stop it after that many seconds."""
    command = time_limited_command("sh -s", time_limit) if time_limit else "sh -s"
    if merge_stderr:
        command = f"{{ {command}; }} 2>&1"
    stdin, stdout, stderr = client.exec_command(command, timeout=timeout)
    stdin.write(script)
    stdin.flush()
    stdin.channel.shutdown_write()
    out = stdout.read(256_000).decode("utf-8", errors="replace")
    err = stderr.read(64_000).decode("utf-8", errors="replace")
    code = stdout.channel.recv_exit_status()
    if code:
        error_output = (err or out or f"Remote command exited with status {code}.").strip()
        raise RuntimeError(error_output[-20000:] if merge_stderr else error_output[-1200:])
    return out.strip() if strip_output else out


def build_folder_target(folder: ProjectPoolBuildFolder) -> str:
    root = validate_build_root(folder.build_root)
    if not PROJECT_NAME_PATTERN.fullmatch(folder.project_name):
        raise RuntimeError("The tracked project folder name is invalid; refusing remote filesystem changes.")
    target = posixpath.join(root, folder.project_name)
    if folder.folder_path != target or posixpath.dirname(folder.folder_path) != root:
        raise RuntimeError("The tracked folder is outside its configured build location; refusing remote filesystem changes.")
    return target
