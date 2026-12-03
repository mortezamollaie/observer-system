"""Running project commands and detecting the ports a project publishes."""

import posixpath
import re
import shlex

from app.db.models.project_pools import ProjectPoolBuildFolder
from app.db.models.servers import MonitoredServer
from app.services.project_pools.build_remote import (
    FOLDER_MARKER,
    build_folder_target,
    connect_build_server,
    run_build_script,
)


def run_remote_project_commands(
    server: MonitoredServer,
    folder: ProjectPoolBuildFolder,
    commands: str,
    timeout_seconds: int = 1800,
) -> tuple[int, str]:
    """Run the user's multiline shell script from the verified project folder."""
    if not isinstance(timeout_seconds, int) or not 1 <= timeout_seconds <= 1800:
        raise ValueError("Command timeout must be between 1 and 1,800 seconds.")
    if not commands.strip() or len(commands.encode("utf-8")) > 20000 or "\x00" in commands:
        raise ValueError("Enter one or more commands, up to 20 KB of text.")
    target = build_folder_target(folder)
    q = shlex.quote
    marker = posixpath.join(target, FOLDER_MARKER)
    script = f"""set -eu
target={q(target)}
marker={q(marker)}
expected={q(folder.public_id)}
[ -d "$target" ] && [ ! -L "$target" ] && [ -f "$marker" ] && [ ! -L "$marker" ] && [ "$(cat -- "$marker")" = "$expected" ] || {{ echo 'The tracked project folder could not be verified; refusing to run commands.' >&2; exit 72; }}
cd -- "$target"
printf '[Observer] Running commands in %s\\n' "$PWD"
""" + commands + "\n"
    client = None
    try:
        client = connect_build_server(server)
        output = run_build_script(
            client, script, timeout=timeout_seconds, strip_output=False, merge_stderr=True, time_limit=timeout_seconds,
        )
        return 0, output[-20000:]
    except RuntimeError as error:
        return 1, str(error)[-20000:]
    finally:
        if client is not None:
            client.close()


def detect_remote_project_ports(
    server: MonitoredServer,
    folder: ProjectPoolBuildFolder,
) -> tuple[list[dict[str, str | int]], str]:
    """Find TCP listeners owned by project processes or containers launched from this folder."""
    target = build_folder_target(folder)
    q = shlex.quote
    marker = posixpath.join(target, FOLDER_MARKER)
    script = f"""set -eu
target={q(target)}
marker={q(marker)}
expected={q(folder.public_id)}
[ -d "$target" ] && [ ! -L "$target" ] && [ -f "$marker" ] && [ ! -L "$marker" ] && [ "$(cat -- "$marker")" = "$expected" ] || {{ echo 'The tracked project folder could not be verified; refusing to inspect its ports.' >&2; exit 76; }}
sleep 1
if command -v ss >/dev/null 2>&1; then
  listeners=$(ss -H -lntp 2>/dev/null || true)
  printf '%s\\n' "$listeners" | while IFS= read -r line; do
    [ -n "$line" ] || continue
    local_endpoint=$(printf '%s\\n' "$line" | awk '{{print $4}}')
    port=${{local_endpoint##*:}}
    bind_address=${{local_endpoint%:*}}
    case "$bind_address" in \\[*\\]) bind_address=${{bind_address#\\[}}; bind_address=${{bind_address%\\]}} ;; esac
    case "$port" in ''|*[!0-9]*) continue ;; esac
    pids=$(printf '%s\\n' "$line" | grep -oE 'pid=[0-9]+' | cut -d= -f2 | sort -u || true)
    for pid in $pids; do
      process_cwd=$(readlink "/proc/$pid/cwd" 2>/dev/null || true)
      case "$process_cwd" in "$target"|"$target"/*)
        process_name=$(ps -p "$pid" -o comm= 2>/dev/null | tr '\\t\\r\\n' ' ' | cut -c1-80 || true)
        printf 'PORT\\tTCP\\t%s\\t%s\\t%s\\tprocess\\n' "$port" "$bind_address" "$process_name"
      ;; esac
    done
  done
else
  printf 'WARN\\tss-unavailable\\n'
fi

docker_mode=''
if command -v docker >/dev/null 2>&1; then
  if docker info >/dev/null 2>&1; then docker_mode='direct'
  elif command -v sudo >/dev/null 2>&1 && sudo -n docker info >/dev/null 2>&1; then docker_mode='sudo'
  fi
fi
docker_run() {{
  if [ "$docker_mode" = 'sudo' ]; then sudo -n docker "$@"
  else docker "$@"
  fi
}}
if [ -n "$docker_mode" ]; then
  for label_filter in "com.docker.compose.project.working_dir=$target" "observer.project-pool-folder=$expected"; do
    container_ids=$(docker_run ps -q --filter "label=$label_filter" 2>/dev/null || true)
    for container_id in $container_ids; do
      docker_run inspect --format '{{{{$service := index .Config.Labels "com.docker.compose.service"}}}}{{{{if not $service}}}}{{{{$service = .Name}}}}{{{{end}}}}{{{{range $containerPort, $bindings := .NetworkSettings.Ports}}}}{{{{range $bindings}}}}{{{{if .HostPort}}}}{{{{printf "PORT\\t%s\\t%s\\t%s\\t%s\\tcontainer\\n" $containerPort .HostPort .HostIp $service}}}}{{{{end}}}}{{{{end}}}}{{{{end}}}}' "$container_id" 2>/dev/null || true
    done
  done
else
  printf 'WARN\\tdocker-unavailable\\n'
fi
"""
    client = None
    try:
        client = connect_build_server(server)
        output = run_build_script(client, script, timeout=60, strip_output=False)
    finally:
        if client is not None:
            client.close()

    ports: dict[tuple[str, int, str], dict[str, str | int]] = {}
    warnings: list[str] = []
    warning_labels = {
        "ss-unavailable": "The server does not have `ss`; process listeners could not be inspected.",
        "docker-unavailable": "Docker could not be inspected for containers started from this project.",
    }
    for line in output.splitlines():
        parts = line.split("\t")
        if len(parts) == 2 and parts[0] == "WARN":
            message = warning_labels.get(parts[1])
            if message:
                warnings.append(message)
            continue
        if len(parts) != 6 or parts[0] != "PORT":
            continue
        _, protocol, raw_port, bind_address, service, source = parts
        container_port, _, container_protocol = protocol.partition("/")
        port_value = raw_port
        detected_protocol = container_protocol if source == "container" else protocol
        if detected_protocol.lower() != "tcp" or not port_value.isdigit():
            continue
        port_number = int(port_value)
        if not 1 <= port_number <= 65535:
            continue
        if source == "container" and (not container_port.isdigit() or not 1 <= int(container_port) <= 65535):
            continue
        address = bind_address.strip() or "0.0.0.0"
        address = re.sub(r"[^A-Za-z0-9:.*_-]", "", address)[:80] or "unknown"
        safe_service = re.sub(r"[^A-Za-z0-9_.+-]", "", service)[:80]
        key = ("TCP", port_number, address)
        port_record = ports.setdefault(key, {
            "protocol": "TCP",
            "port": port_number,
            "bind_address": address,
            "service": safe_service,
            "source": "container" if source == "container" else "process",
        })
        if source == "container":
            port_record["source"] = "container"
            port_record["service"] = safe_service or port_record["service"]
            port_record["container_port"] = int(container_port)
        elif not port_record["service"]:
            port_record["service"] = safe_service

    if len(warnings) == 2:
        warnings = ["Port inspection is unavailable: the server lacks `ss` and Docker is not accessible to the Observer SSH account."]
    return sorted(ports.values(), key=lambda item: (int(item["port"]), str(item["bind_address"])))[:32], " ".join(warnings)[:500]
