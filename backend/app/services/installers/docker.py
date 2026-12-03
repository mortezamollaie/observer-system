"""Docker Engine and Docker Swarm installers: preflight inspection, command plans and step results."""

import re
import shlex

import paramiko
from fastapi import HTTPException

from app.services.servers.remote_shell import read_bounded

_DOCKER_APT_ARCHITECTURES = {"amd64", "arm64", "armhf", "ppc64el", "s390x"}


_DOCKER_CONFLICTING_PACKAGES = (
    "docker.io", "docker-compose", "docker-compose-v2", "docker-doc", "docker-buildx",
    "podman-docker", "containerd", "runc",
)


def docker_command_plan(distribution: str, codename: str, architecture: str) -> list[dict[str, str]]:
    key_file = "/etc/apt/keyrings/docker.asc"
    source_file = "/etc/apt/sources.list.d/docker.sources"
    repo_uri = f"https://download.docker.com/linux/{distribution}"
    key_uri = f"{repo_uri}/gpg"

    def privileged(command: str) -> str:
        return f'if [ "$(id -u)" -eq 0 ]; then {command}; else sudo -n {command}; fi'

    def privileged_env(command: str) -> str:
        return f'if [ "$(id -u)" -eq 0 ]; then DEBIAN_FRONTEND=noninteractive {command}; else sudo -n env DEBIAN_FRONTEND=noninteractive {command}; fi'

    source_lines = [
        "Types: deb",
        f"URIs: {repo_uri}",
        f"Suites: {codename}",
        "Components: stable",
        f"Architectures: {architecture}",
        f"Signed-By: {key_file}",
    ]
    printf_source = "printf '%s\\n' " + " ".join(shlex.quote(line) for line in source_lines)
    source_command = (
        f"if [ \"$(id -u)\" -eq 0 ]; then {printf_source} | tee {shlex.quote(source_file)} >/dev/null; "
        f"else {printf_source} | sudo -n tee {shlex.quote(source_file)} >/dev/null; fi"
    )
    key_command = (
        'key_tmp="$(mktemp)" || exit 1; '
        f'if ! curl -fsSL {shlex.quote(key_uri)} -o "$key_tmp"; then rm -f "$key_tmp"; exit 1; fi; '
        f'if [ "$(id -u)" -eq 0 ]; then install -m 0644 "$key_tmp" {shlex.quote(key_file)}; '
        f'else sudo -n install -m 0644 "$key_tmp" {shlex.quote(key_file)}; fi; '
        'key_status=$?; rm -f "$key_tmp"; exit "$key_status"'
    )
    verify = (
        "if [ \"$(id -u)\" -eq 0 ]; then "
        "docker version --format '{{.Server.Version}}' && docker compose version; "
        "else sudo -n docker version --format '{{.Server.Version}}' && sudo -n docker compose version; fi && "
        "systemctl is-enabled --quiet docker && systemctl is-active --quiet docker"
    )

    return [
        {"id": "apt-update", "title": "Update the existing APT package indexes", "command": privileged("apt-get update")},
        {"id": "prerequisites", "title": "Install HTTPS and certificate prerequisites", "command": privileged("apt-get install -y ca-certificates curl")},
        {"id": "keyrings", "title": "Prepare the APT keyring directory", "command": privileged("install -m 0755 -d /etc/apt/keyrings")},
        {"id": "signing-key", "title": "Add Docker's official repository signing key", "command": key_command},
        {"id": "key-permissions", "title": "Allow APT to read the Docker signing key", "command": privileged(f"chmod a+r {shlex.quote(key_file)}")},
        {"id": "repository", "title": "Add Docker's stable APT repository", "command": source_command},
        {"id": "repository-update", "title": "Update APT indexes with the Docker repository", "command": privileged("apt-get update")},
        {
            "id": "packages",
            "title": "Install Docker Engine, Buildx, and Compose v2",
            "command": privileged_env("apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin"),
        },
        {"id": "service", "title": "Enable and start the Docker service", "command": privileged("systemctl enable --now docker")},
        {"id": "verify", "title": "Verify Docker Engine, Compose, and service status", "command": verify},
    ]


def docker_remote_result(client: paramiko.SSHClient, command: str, timeout: int = 20) -> tuple[int, str, str]:
    code, stdout, stderr, _ = read_bounded(
        client.exec_command(command, timeout=timeout, get_pty=False)[1].channel,
        timeout=timeout,
        cap=24000,
    )
    return code, stdout, stderr


def inspect_docker_swarm_support(client: paramiko.SSHClient, advertise_addr: str | None = None) -> dict:
    docker_code, _, _ = docker_remote_result(client, "command -v docker >/dev/null 2>&1", timeout=10)
    if docker_code != 0:
        raise HTTPException(
            status_code=409,
            detail="Docker is not installed on the selected server. Install Docker first, then initialize Docker Swarm.",
        )

    uid_code, uid_output, _ = docker_remote_result(client, "id -u", timeout=10)
    if uid_code != 0 or not uid_output.strip().isdigit():
        raise HTTPException(status_code=502, detail="Could not determine the SSH account's permissions on this server")
    docker_command = "docker"
    version_code, _, _ = docker_remote_result(client, "docker version --format '{{.Server.Version}}'", timeout=15)
    if version_code != 0 and uid_output.strip() != "0":
        sudo_code, _, _ = docker_remote_result(client, "sudo -n true", timeout=10)
        if sudo_code == 0:
            docker_command = "sudo -n docker"
            version_code, _, _ = docker_remote_result(
                client,
                "sudo -n docker version --format '{{.Server.Version}}'",
                timeout=15,
            )
    if version_code != 0:
        raise HTTPException(
            status_code=409,
            detail="Docker is installed, but its Engine is not running or accessible. Start Docker Engine and try again.",
        )

    state_code, state_output, _ = docker_remote_result(
        client,
        f"{docker_command} info --format '{{{{.Swarm.LocalNodeState}}}}'",
        timeout=15,
    )
    if state_code != 0:
        raise HTTPException(status_code=409, detail="Could not read the Docker Swarm state on the selected server.")

    state = state_output.strip().lower()
    advertise_option = f" --advertise-addr {shlex.quote(advertise_addr)}" if advertise_addr else ""
    steps = [
        {
            "id": "initialize",
            "title": "Initialize Docker Swarm",
            "command": f"{docker_command} swarm init{advertise_option}",
        },
        {
            "id": "verify",
            "title": "Verify that Swarm is active",
            "command": f"{docker_command} info --format '{{{{.Swarm.LocalNodeState}}}}' | grep -qx active",
        },
    ]
    if state == "active":
        return {"already_installed": True, "swarm_state": state, "steps": steps}
    if state != "inactive":
        raise HTTPException(
            status_code=409,
            detail=f"Docker reports Swarm state '{state or 'unknown'}'. Resolve the current Swarm state before initializing another Swarm.",
        )
    return {"already_installed": False, "steps": steps}


def docker_swarm_remote_result(client: paramiko.SSHClient, command: str, timeout: int = 120) -> tuple[int, str, str]:
    code, stdout, stderr = docker_remote_result(client, command, timeout=timeout)
    if code == 0:
        # docker swarm init prints manager and worker join tokens; keep them out of task history.
        message = "Docker Swarm initialized successfully." if " swarm init" in command else "Docker Swarm is active."
        return code, message, ""
    scrub = lambda value: re.sub(r"SWMTKN-[A-Za-z0-9_-]+", "[redacted]", value)
    return code, scrub(stdout), scrub(stderr)


def inspect_docker_support(client: paramiko.SSHClient) -> dict:
    uid_code, uid_output, _ = docker_remote_result(client, "id -u", timeout=10)
    if uid_code != 0 or not uid_output.strip().isdigit():
        raise HTTPException(status_code=502, detail="Could not determine the SSH account's permissions on this server")
    if uid_output.strip() != "0":
        sudo_code, _, _ = docker_remote_result(client, "sudo -n true", timeout=10)
        if sudo_code != 0:
            raise HTTPException(status_code=409, detail="Docker installation requires root access or passwordless sudo on the selected server")

    apt_code, _, _ = docker_remote_result(
        client,
        "command -v apt-get >/dev/null 2>&1 && command -v dpkg >/dev/null 2>&1 && command -v dpkg-query >/dev/null 2>&1",
        timeout=10,
    )
    if apt_code != 0:
        raise HTTPException(status_code=409, detail="Docker Installer currently supports Ubuntu and Debian servers that use APT")

    _, os_release, _ = docker_remote_result(client, "cat /etc/os-release", timeout=10)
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
        raise HTTPException(status_code=409, detail="Docker Installer requires a supported Ubuntu or Debian release with a version codename")

    arch_code, architecture_output, _ = docker_remote_result(client, "dpkg --print-architecture", timeout=10)
    architecture = architecture_output.strip()
    if arch_code != 0 or architecture not in _DOCKER_APT_ARCHITECTURES:
        raise HTTPException(status_code=409, detail=f"Docker's APT repository does not support the detected architecture: {architecture or 'unknown'}")

    steps = docker_command_plan(distribution, codename, architecture)
    if uid_output.strip() == "0":
        docker_version_command = "docker version --format '{{.Server.Version}}'"
        compose_version_command = "docker compose version"
    else:
        docker_version_command = "sudo -n docker version --format '{{.Server.Version}}'"
        compose_version_command = "sudo -n docker compose version"
    docker_code, _, _ = docker_remote_result(client, docker_version_command, timeout=15)
    compose_code, _, _ = docker_remote_result(client, compose_version_command, timeout=15)
    enabled_code, _, _ = docker_remote_result(client, "systemctl is-enabled --quiet docker", timeout=10)
    active_code, _, _ = docker_remote_result(client, "systemctl is-active --quiet docker", timeout=10)
    already_installed = docker_code == 0 and compose_code == 0 and enabled_code == 0 and active_code == 0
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
        + " ".join(_DOCKER_CONFLICTING_PACKAGES)
        + " 2>/dev/null || true"
    )
    _, conflict_output, _ = docker_remote_result(client, conflict_command, timeout=15)
    conflicts = []
    for line in conflict_output.splitlines():
        status_text, separator, package_name = line.partition("\t")
        if separator and status_text.strip() == "install ok installed":
            conflicts.append(package_name.strip())
    if conflicts:
        conflict_list = ", ".join(sorted(set(conflicts)))
        raise HTTPException(
            status_code=409,
            detail=f"Conflicting Docker packages are installed ({conflict_list}). Remove them before using Docker Installer.",
        )

    return {
        "already_installed": False,
        "distribution": distribution,
        "codename": codename,
        "architecture": architecture,
        "steps": steps,
    }
