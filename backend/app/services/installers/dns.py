"""systemd-resolved DNS changer: preflight inspection, command plan and step results."""

import shlex

import paramiko
from fastapi import HTTPException

from app.services.servers.remote_shell import read_bounded

_DNS_CONFIG_DIRECTORY = "/etc/systemd/resolved.conf.d"


_DNS_CONFIG_FILE = f"{_DNS_CONFIG_DIRECTORY}/99-observer-dns.conf"


def dns_configuration(nameservers: list[str]) -> str:
    return f"[Resolve]\nDNS={' '.join(nameservers)}"


def dns_command_plan(nameservers: list[str]) -> list[dict[str, str]]:
    config_path = shlex.quote(_DNS_CONFIG_FILE)
    directory = shlex.quote(_DNS_CONFIG_DIRECTORY)
    dns_line = f"DNS={' '.join(nameservers)}"

    def privileged(command: str) -> str:
        return f'if [ "$(id -u)" -eq 0 ]; then {command}; else sudo -n {command}; fi'

    printf_command = "printf '%s\\n' '[Resolve]' " + shlex.quote(dns_line)
    root_write = f"{printf_command} | tee {config_path} >/dev/null"
    sudo_write = f"{printf_command} | sudo -n tee {config_path} >/dev/null"
    verify = (
        f"systemctl is-enabled --quiet systemd-resolved && "
        f"systemctl is-active --quiet systemd-resolved && "
        f"grep -Fxq '[Resolve]' {config_path} && "
        f"grep -Fxq {shlex.quote(dns_line)} {config_path} && "
        f"LC_ALL=C resolvectl dns | awk -v expected={shlex.quote(' '.join(nameservers))} "
        + shlex.quote('$1 == "Global:" { for (i = 2; i <= NF; i++) actual[$i] = 1 } END { count = split(expected, wanted, " "); for (i = 1; i <= count; i++) if (!(wanted[i] in actual)) exit 1 }')
    )
    return [
        {
            "id": "directory",
            "title": "Create the persistent configuration directory",
            "command": privileged(f"install -d -m 0755 {directory}"),
        },
        {
            "id": "configuration",
            "title": "Save the DNS resolver addresses",
            "command": f"if [ \"$(id -u)\" -eq 0 ]; then {root_write}; else {sudo_write}; fi",
        },
        {
            "id": "enable",
            "title": "Enable systemd-resolved at startup",
            "command": privileged("systemctl enable --now systemd-resolved"),
        },
        {
            "id": "restart",
            "title": "Restart systemd-resolved to apply the DNS settings",
            "command": privileged("systemctl restart systemd-resolved"),
        },
        {
            "id": "verify",
            "title": "Verify the saved configuration and active service",
            "command": verify,
        },
    ]


def dns_remote_result(client: paramiko.SSHClient, command: str, timeout: int = 20) -> tuple[int, str, str]:
    code, stdout, stderr, _ = read_bounded(
        client.exec_command(command, timeout=timeout, get_pty=False)[1].channel,
        timeout=timeout,
        cap=8000,
    )
    return code, stdout, stderr


def inspect_dns_support(client: paramiko.SSHClient, nameservers: list[str]) -> dict:
    uid_code, uid_output, _ = dns_remote_result(client, "id -u", timeout=10)
    if uid_code != 0 or not uid_output.strip().isdigit():
        raise HTTPException(status_code=502, detail="Could not determine the SSH account's permissions on this server")

    is_root = uid_output.strip() == "0"
    if not is_root:
        sudo_code, _, _ = dns_remote_result(client, "sudo -n true", timeout=10)
        if sudo_code != 0:
            raise HTTPException(status_code=409, detail="DNS setup requires root access or passwordless sudo on the selected server")

    support_code, _, _ = dns_remote_result(
        client,
        "command -v systemctl >/dev/null 2>&1 && command -v resolvectl >/dev/null 2>&1 && systemctl cat systemd-resolved.service >/dev/null 2>&1",
        timeout=10,
    )
    if support_code != 0:
        raise HTTPException(status_code=409, detail="This DNS workflow requires Linux with systemd-resolved installed")

    _, config_output, _ = dns_remote_result(client, f"cat {shlex.quote(_DNS_CONFIG_FILE)} 2>/dev/null || true")
    enabled_code, _, _ = dns_remote_result(client, "systemctl is-enabled --quiet systemd-resolved", timeout=10)
    active_code, _, _ = dns_remote_result(client, "systemctl is-active --quiet systemd-resolved", timeout=10)
    effective_code, effective_output, _ = dns_remote_result(client, "LC_ALL=C resolvectl dns", timeout=10)
    global_dns_line = next((line for line in effective_output.splitlines() if line.lstrip().startswith("Global:")), "")
    effective_nameservers = set(global_dns_line.partition(":")[2].split())
    already_installed = (
        config_output.rstrip("\r\n") == dns_configuration(nameservers)
        and enabled_code == 0
        and active_code == 0
        and effective_code == 0
        and all(address in effective_nameservers for address in nameservers)
    )
    return {
        "already_installed": already_installed,
        "nameservers": nameservers,
        "steps": dns_command_plan(nameservers),
    }
