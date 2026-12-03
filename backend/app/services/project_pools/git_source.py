"""Repository access checks and branch pulls inside build folders."""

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


class GitPullError(RuntimeError):
    def __init__(self, message: str, log: str) -> None:
        super().__init__(message)
        self.log = log


def _safe_git_log(value: str, repository_url: str) -> str:
    safe = value.replace(repository_url, "[repository]")
    safe = re.sub(r"(?i)(https?://)[^/\s@]+@", r"\1[redacted]@", safe)
    safe = safe.replace("\r", "\n")
    safe = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", safe)
    return safe[-20000:].strip()


def check_remote_repository_access(server: MonitoredServer, folder: ProjectPoolBuildFolder, repository_url: str) -> None:
    """Verify that Git can read the selected repository while running from its build folder."""
    target = build_folder_target(folder)
    q = shlex.quote
    marker = posixpath.join(target, FOLDER_MARKER)
    script = f"""set -eu
target={q(target)}
marker={q(marker)}
expected={q(folder.public_id)}
[ -d "$target" ] && [ ! -L "$target" ] || {{ echo 'The tracked project folder is not available on the selected server.' >&2; exit 49; }}
[ -f "$marker" ] && [ ! -L "$marker" ] && [ "$(cat -- "$marker")" = "$expected" ] || {{ echo 'The Observer ownership marker does not match; refusing the repository check.' >&2; exit 50; }}
command -v git >/dev/null 2>&1 || {{ echo 'Git is not installed on the selected server.' >&2; exit 51; }}
cd -- "$target"
if command -v timeout >/dev/null 2>&1; then
  if GIT_TERMINAL_PROMPT=0 timeout 45 git ls-remote {q(repository_url)} >/dev/null 2>&1; then
    echo verified
  else
    result=$?
    if [ "$result" -eq 124 ]; then
      echo 'The repository access check timed out from the selected server.' >&2
      exit 52
    fi
    echo 'The selected server could not read this repository. Check its URL, network connection, and Git credentials.' >&2
    exit 53
  fi
else
  if GIT_TERMINAL_PROMPT=0 git ls-remote {q(repository_url)} >/dev/null 2>&1; then
    echo verified
  else
    echo 'The selected server could not read this repository. Check its URL, network connection, and Git credentials.' >&2
    exit 53
  fi
fi
"""
    client = connect_build_server(server)
    try:
        run_build_script(client, script, timeout=90)
    finally:
        client.close()


def pull_remote_repository_branch(
    server: MonitoredServer,
    folder: ProjectPoolBuildFolder,
    repository_url: str,
    branch: str,
    preserve_dotenv: bool = False,
) -> tuple[str, str]:
    """Fetch and check out one branch into the already-created build directory."""
    target = build_folder_target(folder)
    q = shlex.quote
    marker = posixpath.join(target, FOLDER_MARKER)
    script = f"""set -eu
target={q(target)}
marker={q(marker)}
expected={q(folder.public_id)}
repo={q(repository_url)}
branch={q(branch)}
[ -d "$target" ] && [ ! -L "$target" ] || {{ echo 'The tracked project folder is not available on the selected server.' >&2; exit 54; }}
[ -f "$marker" ] && [ ! -L "$marker" ] && [ "$(cat -- "$marker")" = "$expected" ] || {{ echo 'The Observer ownership marker does not match; refusing the repository pull.' >&2; exit 55; }}
command -v git >/dev/null 2>&1 || {{ echo 'Git is not installed on the selected server.' >&2; exit 56; }}
git check-ref-format --branch "$branch" >/dev/null 2>&1 || {{ echo 'Enter a valid Git branch name.' >&2; exit 57; }}
if [ -L "$target/.git" ]; then echo 'The Git metadata path is a symbolic link; refusing the repository pull.' >&2; exit 58; fi
if ! git -C "$target" rev-parse --is-inside-work-tree >/dev/null 2>&1; then git -C "$target" init --quiet; fi
if git -C "$target" remote get-url origin >/dev/null 2>&1; then
  current_repo=$(git -C "$target" remote get-url origin)
  [ "$current_repo" = "$repo" ] || {{ echo 'A different repository is already initialized in the project folder.' >&2; exit 59; }}
else
  git -C "$target" remote add origin "$repo"
fi
log_file=$(mktemp "$target/.observer-git-pull.XXXXXX")
env_backup=''
restore_files() {{
  result=$?
  trap - EXIT
  if [ -n "$env_backup" ]; then
    if [ -f "$env_backup/.env" ]; then
      mv -fT -- "$env_backup/.env" "$target/.env" || {{ echo "Could not restore .env; the original is preserved in $env_backup/.env" >&2; exit 62; }}
    fi
    rmdir -- "$env_backup" || true
  fi
  rm -f -- "$log_file"
  exit "$result"
}}
trap restore_files EXIT
trap 'exit 130' HUP INT TERM
printf 'Fetching branch %s from origin...\\n' "$branch"
if command -v timeout >/dev/null 2>&1; then
  if GIT_TERMINAL_PROMPT=0 timeout 120 git -C "$target" fetch --progress --depth 1 origin "refs/heads/$branch" >"$log_file" 2>&1; then
    cat -- "$log_file"
  else
    cat -- "$log_file" >&2
    echo 'Git fetch failed.' >&2
    exit 60
  fi
else
  if GIT_TERMINAL_PROMPT=0 git -C "$target" fetch --progress --depth 1 origin "refs/heads/$branch" >"$log_file" 2>&1; then
    cat -- "$log_file"
  else
    cat -- "$log_file" >&2
    echo 'Git fetch failed.' >&2
    exit 60
  fi
fi
printf 'Checking out branch %s...\\n' "$branch"
if [ {q('1' if preserve_dotenv else '0')} = 1 ] && {{ [ -e "$target/.env" ] || [ -L "$target/.env" ]; }}; then
  [ -f "$target/.env" ] && [ ! -L "$target/.env" ] || {{ echo 'The .env file must be a regular file before updating the project.' >&2; exit 62; }}
  env_backup=$(mktemp -d)
  mv -- "$target/.env" "$env_backup/.env"
fi
if git -C "$target" checkout -B "$branch" FETCH_HEAD >"$log_file" 2>&1; then
  cat -- "$log_file"
else
  cat -- "$log_file" >&2
  echo 'Git fetched the branch but could not check it out in the project folder.' >&2
  exit 61
fi
commit_sha=$(git -C "$target" rev-parse HEAD)
printf 'Pull completed. Commit %s\\nGIT_COMMIT_SHA=%s\\n' "$commit_sha" "$commit_sha"
"""
    client = None
    try:
        client = connect_build_server(server)
        output = run_build_script(client, script, timeout=150)
    except Exception as error:
        raw_log = str(error) or "Git pull failed before a result was returned."
        safe_log = _safe_git_log(raw_log, repository_url)
        raise GitPullError("Could not pull the selected branch. Open the Git log for details.", safe_log) from error
    finally:
        if client is not None:
            client.close()
    safe_log = _safe_git_log(output, repository_url)
    commit_lines = [line.partition("=")[2].strip() for line in output.splitlines() if line.startswith("GIT_COMMIT_SHA=")]
    if not commit_lines or not re.fullmatch(r"[0-9a-fA-F]{40,64}", commit_lines[-1]):
        raise GitPullError("Git returned an invalid commit identifier. Open the Git log for details.", safe_log)
    return commit_lines[-1], safe_log
