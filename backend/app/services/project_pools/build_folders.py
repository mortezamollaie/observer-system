"""Creating project build folders and browsing their files."""

import base64
import posixpath
import shlex

from app.db.models.project_pools import ProjectPoolBuildFolder
from app.db.models.servers import MonitoredServer
from app.services.project_pools.build_remote import (
    FOLDER_MARKER,
    build_folder_target,
    connect_build_server,
    run_build_script,
)


def create_remote_build_folder(server: MonitoredServer, folder: ProjectPoolBuildFolder) -> None:
    target = build_folder_target(folder)
    q = shlex.quote
    marker = posixpath.join(target, FOLDER_MARKER)
    script = f"""set -eu
root={q(folder.build_root)}
target={q(target)}
marker={q(marker)}
mkdir -p -- "$root"
if [ -e "$target" ] || [ -L "$target" ]; then
  [ ! -L "$target" ] && [ -d "$target" ] || {{ echo 'The target exists but is not a normal directory.' >&2; exit 42; }}
  [ -f "$marker" ] && [ ! -L "$marker" ] && [ "$(cat -- "$marker")" = {q(folder.public_id)} ] || {{ echo 'The target folder exists but is not owned by this Observer request.' >&2; exit 43; }}
  echo existing
  exit 0
fi
mkdir -m 0755 -- "$target"
printf '%s\\n' {q(folder.public_id)} > "$marker"
chmod 0644 "$marker"
"""
    client = connect_build_server(server)
    try:
        run_build_script(client, script)
    finally:
        client.close()


def list_remote_project_directory(
    server: MonitoredServer,
    folder: ProjectPoolBuildFolder,
    relative_path: str = "",
) -> tuple[str, list[dict[str, str | int]], bool]:
    """List one directory beneath a tracked project folder without following links."""
    if "\x00" in relative_path or relative_path.startswith("/") or "\\" in relative_path:
        raise ValueError("Choose a directory inside the project folder.")
    components = [part for part in relative_path.split("/") if part not in {"", "."}]
    if any(part == ".." for part in components):
        raise ValueError("Parent-directory paths are not allowed.")
    if any(len(part.encode("utf-8")) > 255 for part in components):
        raise ValueError("The requested directory path is too long.")

    target = build_folder_target(folder)
    q = shlex.quote
    marker = posixpath.join(target, FOLDER_MARKER)
    script = f"""set -eu
target={q(target)}
current="$target"
marker={q(marker)}
expected={q(folder.public_id)}
[ -d "$target" ] && [ ! -L "$target" ] && [ -f "$marker" ] && [ ! -L "$marker" ] && [ "$(cat -- "$marker")" = "$expected" ] || {{ echo 'The tracked project folder could not be verified.' >&2; exit 73; }}
"""
    for component in components:
        script += f'''current="$current"/{q(component)}
[ -d "$current" ] && [ ! -L "$current" ] || {{ echo 'This directory is unavailable or is a symbolic link.' >&2; exit 74; }}
'''
    script += f"""count=0
for entry in "$current"/* "$current"/.[!.]* "$current"/..?*; do
  [ -e "$entry" ] || [ -L "$entry" ] || continue
  name=${{entry##*/}}
  if [ "$current" = "$target" ] && [ "$name" = {q(FOLDER_MARKER)} ]; then continue; fi
  if [ -L "$entry" ]; then kind=link; size=0
  elif [ -d "$entry" ]; then kind=directory; size=0
  elif [ -f "$entry" ]; then kind=file; size=$(wc -c < "$entry")
  else kind=other; size=0
  fi
  modified=$(stat -c '%Y' -- "$entry" 2>/dev/null || printf '0')
  encoded=$(printf '%s' "$name" | base64 | tr -d '\\n')
  printf '%s\\t%s\\t%s\\t%s\\n' "$encoded" "$kind" "$size" "$modified"
  count=$((count + 1))
  [ "$count" -lt 501 ] || break
done
"""
    client = connect_build_server(server)
    try:
        output = run_build_script(client, script, timeout=60)
    finally:
        client.close()

    entries: list[dict[str, str | int]] = []
    for line in output.splitlines():
        parts = line.split("\t", 3)
        if len(parts) != 4:
            continue
        try:
            name = base64.b64decode(parts[0], validate=True).decode("utf-8")
            size = int(parts[2].strip() or "0")
            modified_at = int(parts[3].strip() or "0")
        except (ValueError, UnicodeDecodeError):
            continue
        if name in {"", ".", ".."} or "/" in name:
            continue
        entries.append({"name": name, "type": parts[1], "size": max(0, size), "modified_at": max(0, modified_at)})
    entries.sort(key=lambda item: (item["type"] != "directory", str(item["name"]).casefold()))
    truncated = len(entries) > 500
    return "/".join(components), entries[:500], truncated
