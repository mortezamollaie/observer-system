"""SSH credentials for a server and the host key policy that enforces pinned fingerprints."""

import base64
import hashlib
from io import StringIO

import paramiko

from app.db.models.servers import MonitoredServer


class PinnedHostKeyPolicy(paramiko.MissingHostKeyPolicy):
    """Require an explicit pin before trusting an unknown SSH host key.

    A caller may disable the initial-pin requirement for a non-mutating
    credential probe that only reports the observed fingerprint. Operational
    connections must use an out-of-band verified fingerprint; a mismatch is
    rejected instead of silently trusted.
    """

    def __init__(self, stored_fingerprint: str, require_initial_pin: bool = True) -> None:
        self.stored_fingerprint = stored_fingerprint
        self.require_initial_pin = require_initial_pin
        self.observed_fingerprint: str | None = None
        self.host_key_trusted = False

    def missing_host_key(self, client: paramiko.SSHClient, hostname: str, key: paramiko.PKey) -> None:
        digest = base64.b64encode(hashlib.sha256(key.asbytes()).digest()).decode("ascii").rstrip("=")
        self.observed_fingerprint = f"SHA256:{digest}"
        legacy_fingerprint = f"{key.get_name()}:{key.get_fingerprint().hex()}"
        if self.stored_fingerprint:
            if self.stored_fingerprint not in {self.observed_fingerprint, legacy_fingerprint}:
                raise paramiko.SSHException(
                    "SSH host key does not match the previously pinned key for this server. "
                    "This may indicate a man-in-the-middle attack; verify the server's host key "
                    "out-of-band before trusting it again."
                )
            self.host_key_trusted = True
        if not self.stored_fingerprint and self.require_initial_pin:
            raise paramiko.SSHException("SSH host key requires out-of-band verification before it can be trusted")


def load_private_key(private_key: str) -> paramiko.PKey:
    """Load common PEM/OpenSSH private key types without writing secrets to disk."""
    key_types: list[type[paramiko.PKey]] = [paramiko.RSAKey, paramiko.ECDSAKey, paramiko.Ed25519Key]
    if hasattr(paramiko, "DSSKey"):
        key_types.append(paramiko.DSSKey)
    last_error: Exception | None = None
    for key_type in key_types:
        try:
            return key_type.from_private_key(StringIO(private_key))
        except (paramiko.SSHException, ValueError) as error:
            last_error = error
    raise ValueError("SSH private key format is unsupported or requires a passphrase") from last_error


def resolve_server_connection(server: MonitoredServer) -> dict[str, str | int]:
    group = server.server_group
    if group and group.ssh_private_key_encrypted:
        return {
            "username": group.ssh_username or server.ssh_username,
            "port": group.ssh_port or server.ssh_port,
            "encrypted_key": group.ssh_private_key_encrypted,
        }
    return {
        "username": server.ssh_username,
        "port": server.ssh_port,
        "encrypted_key": server.ssh_private_key_encrypted,
    }
