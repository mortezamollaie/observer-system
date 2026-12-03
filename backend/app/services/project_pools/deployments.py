"""Run project commands and deploy tracked project folders without replacing .env."""

import json
import logging

from sqlalchemy import select

from app.core.clock import utc_now
from app.db.models.project_pools import ProjectPoolBuildFolder, ProjectPoolCommandRun, ProjectPoolRepository
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.db.session import SessionLocal
from app.services.access.servers import require_server_access
from app.services.project_pools.git_source import GitPullError, pull_remote_repository_branch
from app.services.project_pools.project_runtime import (
    detect_remote_project_ports,
    run_remote_project_commands,
)

logger = logging.getLogger(__name__)


COMPOSE_DEPLOY_COMMANDS = """if docker compose version >/dev/null 2>&1; then
  docker_run() { docker "$@"; }
elif command -v sudo >/dev/null 2>&1 && sudo -n docker compose version >/dev/null 2>&1; then
  docker_run() { sudo -n docker "$@"; }
else
  echo 'Docker Compose v2 is required. Install its plugin or choose Saved commands.' >&2
  exit 80
fi
compose_found=0
for candidate in compose.yaml compose.yml docker-compose.yaml docker-compose.yml; do
  if [ -f "$candidate" ] && [ ! -L "$candidate" ]; then compose_found=1; break; fi
done
[ "$compose_found" = 1 ] || { echo 'No Compose file was found in the project root. Choose Saved commands for a custom deployment.' >&2; exit 81; }
project_names=''
project_file=$(mktemp "$target/.observer-compose-projects.XXXXXX")
trap 'rm -f -- "$project_file"' EXIT
container_ids=$(docker_run ps -aq --filter "label=com.docker.compose.project.working_dir=$PWD")
for container_id in $container_ids; do
  docker_run inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$container_id"
done > "$project_file"
project_names=$(sort -u "$project_file" | sed '/^$/d')
rm -f -- "$project_file"
[ "$(printf '%s\\n' "$project_names" | sed '/^$/d' | wc -l)" -le 1 ] || { echo 'Multiple Compose projects use this folder. Choose Saved commands with an explicit project name.' >&2; exit 82; }
compose() {
  if [ -n "$project_names" ]; then docker_run compose --project-directory "$PWD" --project-name "$project_names" "$@"
  else docker_run compose --project-directory "$PWD" "$@"; fi
}
compose config --quiet
compose up -d --build --force-recreate --wait --wait-timeout 120
compose ps
"""


def run_project_command_steps(server, folder, steps: list[dict], on_progress=None) -> tuple[int, str]:
    """Run named commands in order, stopping on the first failure."""
    if not 1 <= len(steps) <= 50:
        raise ValueError("Add between 1 and 50 project command steps before running them.")
    output = []
    total_bytes = 0
    for index, step in enumerate(steps, start=1):
        name = str(step.get("name", "")).strip()
        command_text = str(step.get("command_text", "")).strip()
        timeout_seconds = step.get("timeout_seconds", 1200)
        if not name or not command_text or not isinstance(timeout_seconds, int) or not 1 <= timeout_seconds <= 1800:
            raise ValueError("A project command step is missing its name, command, or valid timeout.")
        total_bytes += len(command_text.encode("utf-8"))
        if total_bytes > 20000:
            raise ValueError("Project commands must not exceed 20 KB in total.")
        output.append(f"[{index:02d}/{len(steps):02d}] {name} · timeout {timeout_seconds}s\n$ {command_text}")
        if on_progress:
            on_progress(f"Running step {index} of {len(steps)}: {name}")
        exit_code, result = run_remote_project_commands(
            server, folder, command_text, timeout_seconds=timeout_seconds,
        )
        output.append(result or ("Command completed." if exit_code == 0 else "Command failed without output."))
        if exit_code != 0:
            output.append(f"Step failed with exit code {exit_code}.")
            output.append(f"Stopped after step {index}; remaining steps were skipped.")
            if on_progress:
                on_progress(f"Step {index} failed: {name}")
            return exit_code, "\n\n".join(output)[-20000:]
        output.append("Step completed successfully.")
        if on_progress:
            on_progress(f"Completed step {index} of {len(steps)}: {name}")
    output.append(f"All {len(steps)} command steps completed successfully.")
    return 0, "\n\n".join(output)[-20000:]


def run_project_deployment(server, folder, repository_url: str, action: str, strategy: str, commands: str):
    if action not in {"update", "redeploy"} or strategy not in {"compose", "commands"}:
        raise ValueError("Choose a valid deployment action and method.")
    if strategy == "commands" and not commands.strip():
        raise ValueError("Save deployment commands before choosing Saved commands.")
    commit_sha = folder.commit_sha
    log = []
    if action == "update":
        if not folder.branch_name:
            raise ValueError("Choose a branch before updating the project.")
        try:
            commit_sha, git_log = pull_remote_repository_branch(
                server, folder, repository_url, folder.branch_name, preserve_dotenv=True,
            )
            log.append(git_log)
        except GitPullError as error:
            return 1, error.log, commit_sha
    if strategy == "compose":
        exit_code, output = run_remote_project_commands(server, folder, COMPOSE_DEPLOY_COMMANDS)
    else:
        try:
            saved_steps = json.loads(commands)
        except (TypeError, json.JSONDecodeError):
            saved_steps = None
        if isinstance(saved_steps, list) and saved_steps:
            exit_code, output = run_project_command_steps(server, folder, saved_steps)
        else:
            # Existing deployments may still have the earlier multiline script format.
            exit_code, output = run_remote_project_commands(server, folder, commands)
    log.append(output)
    return exit_code, "\n".join(log)[-20000:], commit_sha


def claim_next_project_deployment() -> int | None:
    with SessionLocal.begin() as database:
        run = database.scalar(select(ProjectPoolCommandRun).where(
            ProjectPoolCommandRun.status == "queued",
            ProjectPoolCommandRun.operation.in_(("update", "redeploy", "steps")),
        ).order_by(ProjectPoolCommandRun.created_at, ProjectPoolCommandRun.id).with_for_update(skip_locked=True).limit(1))
        if run is None:
            return None
        run.status = "running"
        folder = database.get(ProjectPoolBuildFolder, run.build_folder_id)
        if folder:
            folder.commands_last_status = "running"
        return run.id


def recover_project_deployments() -> None:
    with SessionLocal.begin() as database:
        runs = database.scalars(select(ProjectPoolCommandRun).where(
            ProjectPoolCommandRun.status == "running",
            ProjectPoolCommandRun.operation.in_(("update", "redeploy", "steps")),
        )).all()
        for run in runs:
            run.status, run.exit_code = "failed", 1
            run.output = "The project operation was interrupted by a worker restart. Check the server state before retrying."
            folder = database.get(ProjectPoolBuildFolder, run.build_folder_id)
            if folder and folder.commands_last_run_at == run.created_at:
                folder.commands_last_status, folder.commands_last_exit_code = "failed", 1
                folder.commands_last_output = run.output


def recover_interrupted_project_requests() -> None:
    """Fail pulls and synchronous command runs that an API restart cut off, so the project unlocks."""
    message = "The project operation was interrupted by an API restart. Check the server state before retrying."
    with SessionLocal.begin() as database:
        for folder in database.scalars(select(ProjectPoolBuildFolder).where(
            ProjectPoolBuildFolder.pull_status == "running",
        )).all():
            folder.pull_status = "failed"
            folder.pull_log = f"{folder.pull_log}\n{message}"[-20000:]
        runs = database.scalars(select(ProjectPoolCommandRun).where(
            ProjectPoolCommandRun.status == "running",
            ProjectPoolCommandRun.operation == "commands",
        )).all()
        for run in runs:
            run.status, run.exit_code, run.output = "failed", 1, message
            folder = database.get(ProjectPoolBuildFolder, run.build_folder_id)
            if folder and folder.commands_last_run_at == run.created_at:
                folder.commands_last_status, folder.commands_last_exit_code = "failed", 1
                folder.commands_last_output = message


def execute_project_deployment(run_id: int) -> None:
    with SessionLocal() as database:
        run = database.get(ProjectPoolCommandRun, run_id)
        if run is None or run.status != "running":
            return
        folder = database.get(ProjectPoolBuildFolder, run.build_folder_id)
        commit_sha = folder.commit_sha if folder else ""
        ports, warning = None, ""
        try:
            if folder is None or folder.cleaned_at or folder.status not in {"waiting", "retained"}:
                raise ValueError("The project folder is no longer available for deployment.")
            server = database.get(MonitoredServer, folder.server_id)
            repository = database.get(ProjectPoolRepository, folder.repository_id)
            user = database.get(User, run.created_by_user_id) if run.created_by_user_id else None
            if server is None or repository is None or user is None or not user.is_active:
                raise ValueError("The project's server, repository, or requesting user is no longer available.")
            require_server_access(user, server, "operator", database)
            if run.operation == "steps":
                steps = json.loads(run.commands)

                def persist_command_step_progress(message: str) -> None:
                    try:
                        with SessionLocal.begin() as progress_database:
                            progress_run = progress_database.get(ProjectPoolCommandRun, run_id)
                            progress_folder = progress_database.get(ProjectPoolBuildFolder, folder.id)
                            if not progress_run or progress_run.status != "running" or not progress_folder:
                                return
                            progress_run.output = message
                            if progress_folder.commands_last_run_at == progress_run.created_at:
                                progress_folder.commands_last_output = message
                    except Exception:
                        logger.exception("Could not persist project command progress run_id=%s", run_id)

                exit_code, output = run_project_command_steps(server, folder, steps, persist_command_step_progress)
            else:
                exit_code, output, commit_sha = run_project_deployment(
                    server, folder, repository.url, run.operation, run.deployment_method, run.commands,
                )
            if exit_code == 0:
                try:
                    ports, warning = detect_remote_project_ports(server, folder)
                except Exception:
                    warning = "Deployment completed, but project ports could not be refreshed. Scan them again."
        except Exception as error:
            exit_code = 1
            output = str(getattr(error, "detail", "") or error)[:2000] or "Could not deploy the project."
        run.status = "success" if exit_code == 0 else "failed"
        run.exit_code, run.output = exit_code, output[-20000:]
        if folder and folder.commands_last_run_at == run.created_at:
            folder.commands_last_status = run.status
            folder.commands_last_exit_code, folder.commands_last_output = exit_code, run.output
            folder.commit_sha = commit_sha
            if ports is not None:
                folder.detected_ports, folder.ports_checked_at = ports, utc_now()
            folder.port_scan_warning = warning
        database.commit()
