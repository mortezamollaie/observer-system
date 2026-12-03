"""Nginx installer: preflight inspection, command plan and step results."""

import re
import shlex

import paramiko
from fastapi import HTTPException

from app.services.servers.remote_shell import read_bounded

_NGINX_CONFLICTING_PACKAGES = ("nginx-full", "nginx-light", "nginx-extras")


def nginx_command_plan() -> list[dict[str, str]]:
    def privileged(command: str) -> str:
        return f'if [ "$(id -u)" -eq 0 ]; then {command}; else sudo -n {command}; fi'

    def privileged_env(command: str) -> str:
        return f'if [ "$(id -u)" -eq 0 ]; then DEBIAN_FRONTEND=noninteractive {command}; else sudo -n env DEBIAN_FRONTEND=noninteractive {command}; fi'

    return [
        {"id": "apt-update", "title": "Update the existing APT package indexes", "command": privileged("apt-get update")},
        {"id": "packages", "title": "Install Nginx from the distribution repository", "command": privileged_env("apt-get install -y nginx")},
        {"id": "config-test", "title": "Test the Nginx configuration", "command": privileged("nginx -t")},
        {"id": "service", "title": "Enable and start the Nginx service", "command": privileged("systemctl enable --now nginx")},
        {
            "id": "verify",
            "title": "Verify the Nginx version and service status",
            "command": privileged("nginx -v 2>&1") + " && systemctl is-enabled --quiet nginx && systemctl is-active --quiet nginx",
        },
    ]


def nginx_remote_result(client: paramiko.SSHClient, command: str, timeout: int = 20) -> tuple[int, str, str]:
    code, stdout, stderr, _ = read_bounded(
        client.exec_command(command, timeout=timeout, get_pty=False)[1].channel,
        timeout=timeout,
        cap=24000,
    )
    return code, stdout, stderr


def inspect_nginx_support(client: paramiko.SSHClient) -> dict:
    uid_code, uid_output, _ = nginx_remote_result(client, "id -u", timeout=10)
    if uid_code != 0 or not uid_output.strip().isdigit():
        raise HTTPException(status_code=502, detail="Could not determine the SSH account's permissions on this server")
    is_root = uid_output.strip() == "0"
    if not is_root:
        sudo_code, _, _ = nginx_remote_result(client, "sudo -n true", timeout=10)
        if sudo_code != 0:
            raise HTTPException(status_code=409, detail="Nginx installation requires root access or passwordless sudo on the selected server")

    support_code, _, _ = nginx_remote_result(
        client,
        "command -v apt-get >/dev/null 2>&1 && command -v dpkg >/dev/null 2>&1 && command -v dpkg-query >/dev/null 2>&1 && command -v systemctl >/dev/null 2>&1",
        timeout=10,
    )
    if support_code != 0:
        raise HTTPException(status_code=409, detail="Nginx Installer currently supports Ubuntu and Debian servers that use APT and systemd")

    _, os_release, _ = nginx_remote_result(client, "cat /etc/os-release", timeout=10)
    release_fields = {}
    for line in os_release.splitlines():
        key, separator, raw_value = line.partition("=")
        if not separator or key not in {"ID", "VERSION_CODENAME", "UBUNTU_CODENAME"}:
            continue
        try:
            parsed = shlex.split(raw_value, posix=True)
        except ValueError:
            continue
        release_fields[key] = parsed[0] if parsed else ""

    distribution = release_fields.get("ID", "").lower()
    codename = (release_fields.get("UBUNTU_CODENAME") if distribution == "ubuntu" else "") or release_fields.get("VERSION_CODENAME", "")
    if distribution not in {"ubuntu", "debian"} or not re.fullmatch(r"[A-Za-z0-9._-]{1,64}", codename):
        raise HTTPException(status_code=409, detail="Nginx Installer requires a supported Ubuntu or Debian release with a version codename")

    architecture_code, architecture_output, _ = nginx_remote_result(client, "dpkg --print-architecture", timeout=10)
    architecture = architecture_output.strip()
    if architecture_code != 0 or not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", architecture):
        raise HTTPException(status_code=409, detail="Could not determine a supported APT architecture for this server")

    steps = nginx_command_plan()
    version_command = "nginx -v 2>&1" if is_root else "sudo -n nginx -v 2>&1"
    config_command = "nginx -t" if is_root else "sudo -n nginx -t"
    version_code, _, _ = nginx_remote_result(client, version_command, timeout=10)
    config_code, _, _ = nginx_remote_result(client, config_command, timeout=15)
    enabled_code, _, _ = nginx_remote_result(client, "systemctl is-enabled --quiet nginx", timeout=10)
    active_code, _, _ = nginx_remote_result(client, "systemctl is-active --quiet nginx", timeout=10)
    already_installed = version_code == 0 and config_code == 0 and enabled_code == 0 and active_code == 0
    if already_installed:
        return {
            "already_installed": True,
            "distribution": distribution,
            "codename": codename,
            "architecture": architecture,
            "steps": steps,
        }

    conflict_command = (
        "dpkg-query -W -f='${Status}\\t${binary:Package}\\n' "
        + " ".join(_NGINX_CONFLICTING_PACKAGES)
        + " 2>/dev/null || true"
    )
    _, conflict_output, _ = nginx_remote_result(client, conflict_command, timeout=15)
    conflicts = []
    for line in conflict_output.splitlines():
        status_text, separator, package_name = line.partition("\t")
        if separator and status_text.strip() == "install ok installed":
            conflicts.append(package_name.strip())
    if conflicts:
        conflict_list = ", ".join(sorted(set(conflicts)))
        raise HTTPException(
            status_code=409,
            detail=f"Another Nginx variant is installed ({conflict_list}). Review it before replacing it with the distribution's default package.",
        )

    return {
        "already_installed": False,
        "distribution": distribution,
        "codename": codename,
        "architecture": architecture,
        "steps": steps,
    }
