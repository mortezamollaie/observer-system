"""Opening pinned SSH sessions to a server, limiting remote run time and reading bounded command output."""

import shlex
from time import monotonic, sleep

import paramiko
from fastapi import HTTPException

from app.core.crypto import decrypt_credential
from app.db.models.servers import MonitoredServer
from app.services.servers.ssh import PinnedHostKeyPolicy, load_private_key, resolve_server_connection


def open_ssh_client(server: MonitoredServer) -> paramiko.SSHClient:
    config = resolve_server_connection(server)
    if not config["encrypted_key"]:
        raise HTTPException(status_code=409, detail="No SSH key is configured for this server or its group")
    client = paramiko.SSHClient()
    policy = PinnedHostKeyPolicy(server.ssh_host_key_fingerprint, require_initial_pin=True)
    client.set_missing_host_key_policy(policy)
    try:
        client.connect(
            hostname=server.address,
            port=int(config["port"]),
            username=str(config["username"]),
            pkey=load_private_key(decrypt_credential(str(config["encrypted_key"]))),
            timeout=10,
            auth_timeout=10,
            banner_timeout=10,
            look_for_keys=False,
            allow_agent=False,
        )
    except Exception:
        client.close()
        raise HTTPException(status_code=502, detail="SSH connection failed. Check the server, SSH access, and host key.") from None
    return client


def connect_pinned_ssh(address: str, fingerprint: str, connection: dict[str, str | int]) -> paramiko.SSHClient:
    """Open a pinned SSH session from captured server data; it blocks, so async callers run it in a thread."""
    if not connection["encrypted_key"]:
        raise RuntimeError("No SSH key is configured for this server or its group")
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(PinnedHostKeyPolicy(fingerprint, require_initial_pin=True))
    try:
        client.connect(
            hostname=address,
            port=int(connection["port"]),
            username=str(connection["username"]),
            pkey=load_private_key(decrypt_credential(str(connection["encrypted_key"]))),
            timeout=10,
            auth_timeout=10,
            banner_timeout=10,
            look_for_keys=False,
            allow_agent=False,
        )
    except Exception:
        client.close()
        raise
    return client


def time_limited_command(command: str, seconds: int) -> str:
    """Wrap a command so the server stops it, and the processes it started, after the time limit.

    Closing the SSH channel does not stop a command that runs without a PTY, so a
    client-side timeout alone leaves it running. `timeout` signals the command's whole
    process group and sends KILL 10 seconds after TERM. It is exec'd, so a signal sent
    over the SSH channel reaches `timeout`, which passes it on to that process group.
    Servers whose `timeout` lacks `-k` run the command in the user's shell without a
    server-side limit, as before.
    """
    shell = '"${SHELL:-/bin/sh}"'
    quoted = shlex.quote(command)
    return (
        f"if timeout -k 1 1 true >/dev/null 2>&1; then exec timeout -k 10 {int(seconds)} {shell} -c {quoted}; "
        f"else exec {shell} -c {quoted}; fi"
    )


def read_bounded(channel, timeout: int = 30, cap: int = 16000) -> tuple[int, str, str, bool]:
    out = bytearray()
    err = bytearray()
    truncated = False
    deadline = monotonic() + timeout
    while not channel.exit_status_ready():
        if monotonic() >= deadline:
            channel.close()
            raise TimeoutError
        while channel.recv_ready():
            chunk = channel.recv(8192)
            remaining = cap - len(out)
            out.extend(chunk[:remaining] if remaining > 0 else b"")
            truncated |= len(chunk) > max(remaining, 0)
        while channel.recv_stderr_ready():
            chunk = channel.recv_stderr(8192)
            remaining = cap - len(err)
            err.extend(chunk[:remaining] if remaining > 0 else b"")
            truncated |= len(chunk) > max(remaining, 0)
        sleep(0.03)
    while channel.recv_ready():
        chunk = channel.recv(8192)
        remaining = cap - len(out)
        out.extend(chunk[:remaining] if remaining > 0 else b"")
        truncated |= len(chunk) > max(remaining, 0)
    while channel.recv_stderr_ready():
        chunk = channel.recv_stderr(8192)
        remaining = cap - len(err)
        err.extend(chunk[:remaining] if remaining > 0 else b"")
        truncated |= len(chunk) > max(remaining, 0)
    return channel.recv_exit_status(), out.decode(errors="replace"), err.decode(errors="replace"), truncated
