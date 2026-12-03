"""Deleting build folders and cleaning up expired ones."""

import logging
import posixpath
import shlex
from datetime import timedelta
from types import SimpleNamespace

import paramiko
from sqlalchemy import exists, or_, select
from sqlalchemy.orm import joinedload

from app.core.clock import utc_now
from app.db.models.project_pools import ProjectPoolBuildFolder, ProjectPoolDomain
from app.db.models.servers import MonitoredServer
from app.db.session import SessionLocal
from app.services.project_pools.build_remote import (
    FOLDER_MARKER,
    build_folder_target,
    connect_build_server,
    run_build_script,
)

logger = logging.getLogger(__name__)


def _cleanup_remote(
    client: paramiko.SSHClient,
    folder: ProjectPoolBuildFolder,
    domain_names: list[str] | None = None,
    remove_project_resources: bool = False,
) -> str:
    target = build_folder_target(folder)
    marker = posixpath.join(target, FOLDER_MARKER)
    q = shlex.quote
    nginx_cleanup = []
    nginx_preflight = []
    for domain_name in domain_names or []:
        available = f"/etc/nginx/sites-available/{domain_name}"
        enabled = f"/etc/nginx/sites-enabled/{domain_name}"
        nginx_marker = f"# Managed by Observer project {folder.public_id}"
        nginx_preflight.append(f'''available={q(available)}
enabled={q(enabled)}
nginx_marker={q(nginx_marker)}
if [ -e "$available" ] || [ -L "$enabled" ] || [ -e "$enabled" ]; then
  if [ -e "$available" ]; then
    grep -Fxq "$nginx_marker" "$available" || {{ echo 'The Nginx site for {domain_name} is not owned by this Observer project; refusing project deletion.' >&2; exit 49; }}
  fi
  if [ -L "$enabled" ]; then
    [ "$(readlink -f "$enabled" 2>/dev/null || readlink -m "$enabled")" = "$(readlink -m "$available")" ] || {{ echo 'The enabled Nginx site for {domain_name} points to another configuration; refusing project deletion.' >&2; exit 50; }}
  elif [ -e "$enabled" ]; then
    echo 'The enabled Nginx site path for {domain_name} is not a symlink; refusing project deletion.' >&2
    exit 51
  fi
  if [ "$(id -u)" -eq 0 ]; then :
  else command -v sudo >/dev/null 2>&1 && sudo -n true || {{ echo 'Configure non-interactive sudo to remove this project Nginx site.' >&2; exit 29; }}
  fi
fi
''')
        nginx_cleanup.append(f'''available={q(available)}
enabled={q(enabled)}
nginx_marker={q(nginx_marker)}
if [ -e "$available" ] || [ -L "$enabled" ] || [ -e "$enabled" ]; then
  if [ -e "$available" ]; then
    grep -Fxq "$nginx_marker" "$available" || {{ echo 'The Nginx site for {domain_name} is not owned by this Observer project; refusing project deletion.' >&2; exit 49; }}
  fi
  if [ -L "$enabled" ]; then
    [ "$(readlink -f "$enabled" 2>/dev/null || readlink -m "$enabled")" = "$(readlink -m "$available")" ] || {{ echo 'The enabled Nginx site for {domain_name} points to another configuration; refusing project deletion.' >&2; exit 50; }}
  elif [ -e "$enabled" ]; then
    echo 'The enabled Nginx site path for {domain_name} is not a symlink; refusing project deletion.' >&2
    exit 51
  fi
  if [ "$(id -u)" -eq 0 ]; then root() {{ "$@"; }}
  else command -v sudo >/dev/null 2>&1 && sudo -n true || {{ echo 'Configure non-interactive sudo to remove this project Nginx site.' >&2; exit 29; }}; root() {{ sudo -n "$@"; }}
  fi
  [ ! -L "$enabled" ] || root rm -f "$enabled"
  [ ! -e "$available" ] || root rm -f "$available"
  nginx_changed=1
fi
''')
    nginx_cleanup_script = "\n".join(nginx_cleanup)
    nginx_preflight_script = "\n".join(nginx_preflight)
    # The working-directory label ties Compose resources to this tracked folder.
    return run_build_script(client, f"""set -eu
target={q(target)}
marker={q(marker)}
expected={q(folder.public_id)}
folder_exists=0
if [ -e "$target" ] || [ -L "$target" ]; then
  [ ! -L "$target" ] || {{ echo 'The tracked folder is a symbolic link; refusing deletion.' >&2; exit 43; }}
  [ -d "$target" ] || {{ echo 'The tracked path is not a directory; refusing deletion.' >&2; exit 44; }}
  [ -f "$marker" ] && [ ! -L "$marker" ] || {{ echo 'The Observer ownership marker is missing or invalid; refusing deletion.' >&2; exit 45; }}
  [ "$(cat -- "$marker")" = "$expected" ] || {{ echo 'The Observer ownership marker does not match; refusing deletion.' >&2; exit 46; }}
  folder_exists=1
fi
{nginx_preflight_script}
process_running=0
if [ "$folder_exists" = 1 ]; then
  for process_dir in /proc/[0-9]*; do
    [ -d "$process_dir" ] || continue
    process_pid=${{process_dir##*/}}
    process_cwd=$(readlink "$process_dir/cwd" 2>/dev/null || true)
    case "$process_cwd" in "$target"|"$target"/*) process_running=1; break ;; esac
  done
fi
if [ "$process_running" = 1 ]; then echo process; exit 0; fi
compose_projects_file=$(mktemp)
standalone_containers_file=$(mktemp)
trap 'rm -f -- "$compose_projects_file" "$standalone_containers_file"' EXIT
docker_mode=''
if command -v docker >/dev/null 2>&1; then
  if docker info >/dev/null 2>&1; then docker_mode='direct'
  elif command -v sudo >/dev/null 2>&1 && sudo -n docker info >/dev/null 2>&1; then docker_mode='sudo'
  else
    echo 'Docker is installed but its daemon is unavailable to this SSH account; keeping the folder.' >&2
    exit 47
  fi
fi
docker_run() {{
  if [ "$docker_mode" = 'sudo' ]; then sudo -n docker "$@"
  else docker "$@"
  fi
}}
if [ -n "$docker_mode" ]; then
  for label_filter in {q('observer.project-pool-folder=' + folder.public_id)} {q('com.docker.compose.project.working_dir=' + target)}; do
    for container_id in $(docker_run ps -aq --filter "label=$label_filter" 2>/dev/null || true); do
      compose_project=$(docker_run inspect --format '{{{{index .Config.Labels "com.docker.compose.project"}}}}' "$container_id" 2>/dev/null || true)
      [ "$compose_project" != '<no value>' ] || compose_project=''
      if [ -n "$compose_project" ]; then printf '%s\\n' "$compose_project" >> "$compose_projects_file"
      else printf '%s\\n' "$container_id" >> "$standalone_containers_file"
      fi
    done
  done
fi
if [ {q('1' if remove_project_resources else '0')} = 0 ]; then
  if [ -s "$compose_projects_file" ] || [ -s "$standalone_containers_file" ]; then echo container; exit 0; fi
elif [ -n "$docker_mode" ]; then
  compose_found=0
  for candidate in compose.yaml compose.yml docker-compose.yaml docker-compose.yml; do
    if [ -f "$target/$candidate" ] && [ ! -L "$target/$candidate" ]; then compose_found=1; break; fi
  done
  if [ -s "$compose_projects_file" ] || [ "$compose_found" = 1 ]; then
    docker_run compose version >/dev/null 2>&1 || {{ echo 'Docker Compose v2 is required to safely remove this project and its managed volumes.' >&2; exit 53; }}
    if [ -s "$compose_projects_file" ] && [ "$compose_found" != 1 ]; then
      echo 'A Compose container belongs to this project, but its Compose file is missing; refusing to guess which volumes are safe to remove.' >&2
      exit 54
    fi
    if [ -s "$compose_projects_file" ]; then
      sort -u "$compose_projects_file" -o "$compose_projects_file"
      while IFS= read -r compose_project; do
        [ -n "$compose_project" ] || continue
        for container_id in $(docker_run ps -aq --filter "label=com.docker.compose.project=$compose_project" 2>/dev/null || true); do
          working_dir=$(docker_run inspect --format '{{{{index .Config.Labels "com.docker.compose.project.working_dir"}}}}' "$container_id" 2>/dev/null || true)
          owner=$(docker_run inspect --format '{{{{index .Config.Labels "observer.project-pool-folder"}}}}' "$container_id" 2>/dev/null || true)
          [ "$working_dir" != '<no value>' ] || working_dir=''
          [ "$owner" != '<no value>' ] || owner=''
          if [ "$working_dir" != "$target" ] && [ "$owner" != "$expected" ]; then
            echo "Compose project $compose_project also has containers outside this Observer folder; refusing to remove shared resources." >&2
            exit 55
          fi
        done
        (cd "$target" && docker_run compose --project-directory "$target" --project-name "$compose_project" down --volumes --remove-orphans)
      done < "$compose_projects_file"
    else
      (cd "$target" && docker_run compose --project-directory "$target" down --volumes --remove-orphans)
    fi
  fi
  while IFS= read -r container_id; do
    [ -n "$container_id" ] || continue
    running=$(docker_run inspect --format '{{{{.State.Running}}}}' "$container_id" 2>/dev/null || true)
    if [ "$running" = true ]; then docker_run stop --time 10 "$container_id" >/dev/null; fi
    docker_run rm -v "$container_id" >/dev/null
  done < "$standalone_containers_file"
fi
nginx_changed=0
{nginx_cleanup_script}
if [ "$nginx_changed" = 1 ]; then
  root nginx -t >/dev/null
  root systemctl reload nginx
fi
if [ "$folder_exists" = 1 ]; then
  [ ! -L "$target" ] && [ -f "$marker" ] && [ "$(cat -- "$marker")" = "$expected" ] || {{ echo 'The ownership check changed; refusing deletion.' >&2; exit 48; }}
  rm -rf -- "$target"
fi
echo deleted
""")


def delete_remote_project_build_folder(
    server: MonitoredServer,
    folder: ProjectPoolBuildFolder,
    domain_names: list[str],
) -> str:
    """Remove the tracked folder, its Observer Nginx routes, and its Compose resources."""
    client = connect_build_server(server)
    try:
        return _cleanup_remote(client, folder, domain_names, remove_project_resources=True)
    finally:
        client.close()


def cleanup_expired_project_pool_build_folders() -> int:
    """Delete unfinished tracked folders and their Observer-managed Nginx routes after one hour."""
    cutoff = utc_now() - timedelta(hours=1)
    stale_cleanup_cutoff = utc_now() - timedelta(minutes=15)
    with SessionLocal() as database:
        folder_ids = database.scalars(
            select(ProjectPoolBuildFolder.id)
            .where(
                ProjectPoolBuildFolder.created_at <= cutoff,
                ProjectPoolBuildFolder.status.in_(("waiting", "abandoned", "create_failed", "cleanup_failed", "cleaning")),
                ProjectPoolBuildFolder.container_started_at.is_(None),
                # A pulled project can hold a .env, domains and deployments, so only its owner removes it.
                or_(ProjectPoolBuildFolder.status != "waiting", ProjectPoolBuildFolder.pulled_at.is_(None)),
                or_(
                    ProjectPoolBuildFolder.status != "cleaning",
                    ProjectPoolBuildFolder.last_cleanup_attempt_at.is_(None),
                    ProjectPoolBuildFolder.last_cleanup_attempt_at <= stale_cleanup_cutoff,
                ),
                ~exists(select(ProjectPoolDomain.id).where(
                    ProjectPoolDomain.project_build_folder_id == ProjectPoolBuildFolder.id,
                    ProjectPoolDomain.nginx_status.in_(("configuring", "removing")),
                    ProjectPoolDomain.nginx_updated_at > utc_now() - timedelta(minutes=15),
                )),
            )
            .order_by(ProjectPoolBuildFolder.created_at, ProjectPoolBuildFolder.id)
        ).all()

    finished = 0
    for folder_id in folder_ids:
        linked_domain_states = []
        try:
            with SessionLocal() as database:
                folder = database.scalar(
                    select(ProjectPoolBuildFolder)
                    .where(ProjectPoolBuildFolder.id == folder_id)
                    .with_for_update(skip_locked=True)
                )
                if (not folder or folder.created_at > cutoff
                        or folder.commands_last_status in {"queued", "running"} or folder.pull_status == "running"
                        or folder.status not in {"waiting", "abandoned", "create_failed", "cleanup_failed", "cleaning"}
                        or (folder.status == "waiting" and folder.pulled_at is not None)
                        or (folder.status == "cleaning" and folder.last_cleanup_attempt_at
                            and folder.last_cleanup_attempt_at > stale_cleanup_cutoff)):
                    continue
                has_active_domain = database.scalar(select(ProjectPoolDomain.id).where(
                    ProjectPoolDomain.project_build_folder_id == folder.id,
                    ProjectPoolDomain.nginx_status.in_(("configuring", "removing")),
                    ProjectPoolDomain.nginx_updated_at > utc_now() - timedelta(minutes=15),
                ).limit(1))
                if has_active_domain:
                    continue
                linked_domains = database.scalars(select(ProjectPoolDomain).where(
                    ProjectPoolDomain.project_build_folder_id == folder.id,
                ).with_for_update()).all()
                linked_domain_states = [
                    (domain.id, domain.domain, domain.nginx_status, domain.is_consumed)
                    for domain in linked_domains
                ]
                for domain in linked_domains:
                    domain.nginx_status = "removing"
                    domain.nginx_updated_at = utc_now()
                folder.status = "cleaning"
                folder.last_cleanup_attempt_at = utc_now()
                snapshot = SimpleNamespace(
                    public_id=folder.public_id,
                    project_name=folder.project_name,
                    build_root=folder.build_root,
                    folder_path=folder.folder_path,
                )
                database.commit()
                server = database.scalar(
                    select(MonitoredServer)
                    .options(joinedload(MonitoredServer.server_group))
                    .where(MonitoredServer.id == folder.server_id)
                )
                if server is None:
                    raise RuntimeError("The registered server was removed; restore it to safely clean this folder.")
                build_folder_target(snapshot)
                client = connect_build_server(server)
                try:
                    outcome = _cleanup_remote(client, snapshot, [name for _, name, _, _ in linked_domain_states])
                finally:
                    client.close()

            with SessionLocal.begin() as database:
                folder = database.get(ProjectPoolBuildFolder, folder_id)
                if not folder:
                    continue
                if outcome == "container":
                    folder.status = "retained"
                    folder.container_started_at = utc_now()
                    folder.last_cleanup_error = "A Docker container carries this build folder's Observer label."
                elif outcome == "process":
                    folder.status = "retained"
                    folder.last_cleanup_error = "A project process is still running from this build folder."
                else:
                    folder.status = "cleaned"
                    folder.cleaned_at = utc_now()
                    folder.last_cleanup_error = ""
                    for domain_id, _, _, _ in linked_domain_states:
                        domain = database.get(ProjectPoolDomain, domain_id)
                        if domain:
                            domain.project_build_folder_id = None
                            domain.project_port = None
                            domain.nginx_status = "removed"
                            domain.nginx_url = ""
                            domain.nginx_error = ""
                            domain.nginx_log = "Nginx route and project folder removed by project cleanup."
                            domain.nginx_updated_at = utc_now()
                            domain.is_consumed = False
                if outcome in {"container", "process"}:
                    for domain_id, _, previous_status, _ in linked_domain_states:
                        domain = database.get(ProjectPoolDomain, domain_id)
                        if domain:
                            domain.nginx_status = previous_status
                            domain.nginx_updated_at = utc_now()
                finished += 1
        except Exception as error:
            message = str(error)[-900:] or "Build folder cleanup failed."
            logger.warning("Could not clean project pool folder %s: %s", folder_id, message)
            with SessionLocal.begin() as database:
                folder = database.get(ProjectPoolBuildFolder, folder_id)
                if folder:
                    terminal = any(token in message.lower() for token in (
                        "refusing", "marker is missing", "marker does not match", "outside its configured",
                    ))
                    folder.status = "blocked" if terminal else "cleanup_failed"
                    folder.last_cleanup_error = message
                for domain_id, _, _, _ in linked_domain_states:
                    domain = database.get(ProjectPoolDomain, domain_id)
                    if domain:
                        domain.nginx_status = "failed"
                        domain.nginx_error = message[-2000:]
                        domain.nginx_log = message[-20000:]
                        domain.nginx_updated_at = utc_now()
            finished += 1
    return finished
