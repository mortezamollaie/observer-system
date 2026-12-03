"""Inspection of Docker Swarm readiness on servers used for project pools."""

from app.services.project_pools.environment_remote import connect_environment_server, run_environment_script


def inspect_server_swarm(server):
    """Read Swarm state and running Docker containers over pinned SSH."""
    client = None
    try:
        client = connect_environment_server(server)
        result = run_environment_script(client, """if ! command -v docker >/dev/null 2>&1; then
  printf '__DOCKER_MISSING__\\n'
  exit 0
fi
if docker info >/dev/null 2>&1; then docker_mode=direct
elif command -v sudo >/dev/null 2>&1 && sudo -n docker info >/dev/null 2>&1; then docker_mode=sudo
else printf '__DOCKER_UNAVAILABLE__\\n'; exit 0
fi
docker_run() {
  if [ "$docker_mode" = sudo ]; then sudo -n docker "$@"
  else docker "$@"
  fi
}
swarm_state=$(docker_run info --format '{{.Swarm.LocalNodeState}}' 2>/dev/null) || { printf '__DOCKER_UNAVAILABLE__\\n'; exit 0; }
printf '__SWARM__\\t%s\\n' "$swarm_state"
docker_run ps --format '__CONTAINER__{{printf "\\t"}}{{.Label "com.docker.compose.project.working_dir"}}{{printf "\\t"}}{{.Label "observer.project-pool-folder"}}{{printf "\\t"}}{{.Names}}{{printf "\\t"}}{{.Status}}' || printf '__CONTAINER_SCAN_FAILED__\\n'
""", timeout=25).strip()
        lines = result.splitlines()
        if lines and lines[0].upper() == "__DOCKER_MISSING__":
            return {
                "status": "unavailable", "detail": "Docker is not installed.",
                "container_scan_status": "complete", "running_containers": [],
            }
        if not lines or lines[0].upper() == "__DOCKER_UNAVAILABLE__":
            return {
                "status": "unavailable", "detail": "Docker Engine is unavailable.",
                "container_scan_status": "unavailable", "running_containers": [],
            }
        state = lines[0].split("\t", 1)[-1].strip().lower()
        if state == "active":
            status, detail = "active", "Docker Swarm is active."
        elif state in {"inactive", "pending", "error", "locked"}:
            status, detail = "inactive", f"Docker Swarm state: {state}."
        else:
            status, detail = "unavailable", "Could not read Docker Swarm state."
        running_containers = []
        scan_status = "complete"
        for line in lines[1:]:
            if line.upper() == "__CONTAINER_SCAN_FAILED__":
                scan_status = "failed"
                continue
            if not line.startswith("__CONTAINER__"):
                continue
            fields = line[len("__CONTAINER__"):].split("\t", 3)
            if len(fields) != 4:
                scan_status = "failed"
                continue
            folder_path, public_id, name, container_status = fields
            running_containers.append({
                "folder_path": folder_path,
                "public_id": public_id,
                "name": name,
                "status": container_status,
            })
        return {
            "status": status, "detail": detail,
            "container_scan_status": scan_status,
            "running_containers": running_containers,
        }
    except Exception as error:
        message = str(error)
        if "SSH key" in message or "private key" in message.lower():
            detail = "Configure an SSH private key for this server."
        elif "host key" in message.lower() or "fingerprint" in message.lower():
            detail = "Verify and pin this server's SSH host key."
        else:
            detail = "Could not connect to this server over SSH."
        return {
            "status": "unavailable", "detail": detail,
            "container_scan_status": "unavailable", "running_containers": [],
        }
    finally:
        if client is not None:
            client.close()
