"""Project .env templates and revision-checked reads and writes."""

import base64
import hashlib
import posixpath
import re
import shlex
from typing import NamedTuple

from app.db.models.project_pools import ProjectPoolBuildFolder
from app.db.models.servers import MonitoredServer
from app.services.project_pools.build_remote import (
    FOLDER_MARKER,
    build_folder_target,
    connect_build_server,
    run_build_script,
)


class EnvFile(NamedTuple):
    content: str
    # SHA-256 of the file's raw bytes, which is what the save check compares with
    # `sha256sum` on the server, so files that are not UTF-8 still match.
    revision: str


def decode_env_output(output: str) -> EnvFile:
    """Decode a script's base64 copy of a .env file; empty output stands for a missing file."""
    raw = base64.b64decode(output)
    return EnvFile(raw.decode("utf-8", errors="replace"), hashlib.sha256(raw).hexdigest())


ENV_TEMPLATE_PATTERNS = (
    re.compile(r"\.env(?:\.[A-Za-z0-9_-]+)?\.(?:example|sample|template|dist)\Z", re.IGNORECASE),
    re.compile(r"(?:env|example|sample|template)\.(?:env|example|sample|template|dist)(?:\.[A-Za-z0-9_-]+)?\Z", re.IGNORECASE),
    re.compile(r"[A-Za-z0-9_-]+\.env\.(?:example|sample|template|dist)\Z", re.IGNORECASE),
)


def _valid_env_template_name(filename: str) -> bool:
    return (
        len(filename) <= 255
        and re.fullmatch(r"[A-Za-z0-9._-]+", filename) is not None
        and filename not in {".", "..", ".env"}
        and any(pattern.fullmatch(filename) for pattern in ENV_TEMPLATE_PATTERNS)
    )


def list_remote_env_templates(server: MonitoredServer, folder: ProjectPoolBuildFolder) -> list[str]:
    target = build_folder_target(folder)
    q = shlex.quote
    marker = posixpath.join(target, FOLDER_MARKER)
    script = f"""set -eu
target={q(target)}
marker={q(marker)}
expected={q(folder.public_id)}
[ -d "$target" ] && [ ! -L "$target" ] && [ -f "$marker" ] && [ "$(cat -- "$marker")" = "$expected" ] || {{ echo 'The tracked project folder could not be verified.' >&2; exit 62; }}
for path in "$target"/.env.example "$target"/.env.sample "$target"/.env.template "$target"/.env.dist "$target"/.env.*.example "$target"/.env.*.sample "$target"/.env.*.template "$target"/.env.*.dist "$target"/*.env.example "$target"/*.env.sample "$target"/*.env.template "$target"/*.env.dist "$target"/env.example "$target"/env.sample "$target"/env.template "$target"/example.env "$target"/example.env.*; do
  [ -f "$path" ] && [ ! -L "$path" ] || continue
  name=${{path##*/}}
  case "$name" in *[!A-Za-z0-9._-]*) continue ;; esac
  printf '%s\\n' "$name"
done
"""
    client = connect_build_server(server)
    try:
        candidates = run_build_script(client, script, timeout=60).splitlines()
    finally:
        client.close()
    return sorted({name for name in candidates if _valid_env_template_name(name)}, key=str.casefold)


def copy_remote_env_template_to_dotenv(server: MonitoredServer, folder: ProjectPoolBuildFolder, filename: str) -> EnvFile:
    if not _valid_env_template_name(filename):
        raise RuntimeError("Choose a supported environment template from the repository root.")
    target = build_folder_target(folder)
    q = shlex.quote
    marker = posixpath.join(target, FOLDER_MARKER)
    script = f"""set -eu
target={q(target)}
source={q(posixpath.join(target, filename))}
marker={q(marker)}
expected={q(folder.public_id)}
[ -d "$target" ] && [ ! -L "$target" ] && [ -f "$marker" ] && [ "$(cat -- "$marker")" = "$expected" ] || {{ echo 'The tracked project folder could not be verified.' >&2; exit 63; }}
[ -f "$source" ] && [ ! -L "$source" ] || {{ echo 'The selected environment template is no longer available.' >&2; exit 64; }}
bytes=$(wc -c < "$source")
[ "$bytes" -le 65536 ] || {{ echo 'The selected environment template is larger than 64 KB.' >&2; exit 65; }}
umask 077
tmp=$(mktemp "$target/.observer-env.XXXXXX")
cp -- "$source" "$tmp"
chmod 0600 "$tmp"
if [ -L "$target/.env" ]; then rm -- "$target/.env"; fi
[ ! -d "$target/.env" ] || {{ rm -f -- "$tmp"; echo 'The .env target is a directory; refusing to overwrite it.' >&2; exit 66; }}
mv -f -- "$tmp" "$target/.env"
chmod 0600 "$target/.env"
base64 < "$target/.env"
"""
    client = connect_build_server(server)
    try:
        return decode_env_output(run_build_script(client, script, timeout=60, strip_output=False))
    finally:
        client.close()


def read_remote_dotenv(server: MonitoredServer, folder: ProjectPoolBuildFolder, allow_missing: bool = False) -> EnvFile:
    target = build_folder_target(folder)
    q = shlex.quote
    marker = posixpath.join(target, FOLDER_MARKER)
    script = f"""set -eu
target={q(target)}
marker={q(marker)}
expected={q(folder.public_id)}
[ -d "$target" ] && [ ! -L "$target" ] && [ -f "$marker" ] && [ "$(cat -- "$marker")" = "$expected" ] || {{ echo 'The tracked project folder could not be verified.' >&2; exit 67; }}
if [ ! -e "$target/.env" ] && [ ! -L "$target/.env" ] && [ {q('1' if allow_missing else '0')} = 1 ]; then exit 0; fi
[ -f "$target/.env" ] && [ ! -L "$target/.env" ] || {{ echo 'The .env file is not available.' >&2; exit 68; }}
bytes=$(wc -c < "$target/.env")
[ "$bytes" -le 65536 ] || {{ echo 'The .env file is larger than 64 KB.' >&2; exit 69; }}
base64 < "$target/.env"
"""
    client = connect_build_server(server)
    try:
        return decode_env_output(run_build_script(client, script, timeout=60, strip_output=False))
    finally:
        client.close()


class EnvRevisionConflict(RuntimeError):
    pass


def write_remote_dotenv(server: MonitoredServer, folder: ProjectPoolBuildFolder, content: str, expected_revision: str | None) -> None:
    """Replace .env only if it still has the revision the editor loaded."""
    encoded = base64.b64encode(content.encode("utf-8")).decode("ascii")
    if len(content.encode("utf-8")) > 65536 or "\x00" in content:
        raise ValueError("The .env content must be valid text no larger than 64 KB.")
    if not expected_revision or not re.fullmatch(r"[a-f0-9]{64}", expected_revision):
        raise ValueError("Reload the environment file before saving it.")
    target = build_folder_target(folder)
    q = shlex.quote
    marker = posixpath.join(target, FOLDER_MARKER)
    script = f"""set -eu
target={q(target)}
marker={q(marker)}
expected={q(folder.public_id)}
[ -d "$target" ] && [ ! -L "$target" ] && [ -f "$marker" ] && [ "$(cat -- "$marker")" = "$expected" ] || {{ echo 'The tracked project folder could not be verified.' >&2; exit 70; }}
umask 077
[ ! -L "$target/.env" ] && [ ! -d "$target/.env" ] || {{ echo 'The .env target must be a regular file.' >&2; exit 71; }}
if [ -f "$target/.env" ]; then current_revision=$(sha256sum -- "$target/.env" | cut -d' ' -f1)
else current_revision=$(printf '' | sha256sum | cut -d' ' -f1); fi
[ "$current_revision" = {q(expected_revision)} ] || {{ echo 'OBSERVER_ENV_REVISION_CONFLICT' >&2; exit 73; }}
temporary=$(mktemp "$target/.observer-env-write.XXXXXX")
trap 'rm -f -- "$temporary"' EXIT
printf '%s' {q(encoded)} | base64 -d > "$temporary"
chmod 0600 "$temporary"
if [ -L "$target/.env" ]; then rm -- "$target/.env"; fi
[ ! -d "$target/.env" ] || {{ rm -f -- "$temporary"; echo 'The .env target is a directory; refusing to overwrite it.' >&2; exit 71; }}
mv -f -- "$temporary" "$target/.env"
chmod 0600 "$target/.env"
"""
    client = connect_build_server(server)
    try:
        run_build_script(client, script, timeout=60)
    except RuntimeError as error:
        if "OBSERVER_ENV_REVISION_CONFLICT" in str(error):
            raise EnvRevisionConflict("The .env file changed on the server. Reload it before saving your changes.") from error
        raise
    finally:
        client.close()
