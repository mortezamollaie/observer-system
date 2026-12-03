"""English Telegram notification templates for command and Git webhook events."""

from typing import Any

MAX_NOTIFICATION_LENGTH = 3900


_OMISSION_NOTE = "\n\n⚠️ Some event details were omitted to fit Telegram's message size limit."


def _clean(value: Any, *, limit: int = 500, fallback: str = "—") -> str:
    if value is None:
        return fallback
    if isinstance(value, bool):
        text = "yes" if value else "no"
    else:
        text = str(value)
    text = " ".join(text.replace("\r", "\n").split())
    if not text:
        return fallback
    return text if len(text) <= limit else f"{text[:limit - 1]}…"


class _MessageBuilder:
    def __init__(self) -> None:
        self.lines: list[str] = []
        self.size = 0
        self.omitted = False
        self.limit = MAX_NOTIFICATION_LENGTH - len(_OMISSION_NOTE)

    def add(self, line: str) -> bool:
        line = str(line)
        added_size = len(line) + (1 if self.lines else 0)
        if self.size + added_size > self.limit:
            self.omitted = True
            return False
        self.lines.append(line)
        self.size += added_size
        return True

    def field(self, emoji: str, label: str, value: Any, *, limit: int = 500) -> bool:
        if value is not None and len(str(value)) > limit:
            self.omitted = True
        return self.add(f"{emoji} {label}: {_clean(value, limit=limit)}")

    def finish(self) -> str:
        message = "\n".join(self.lines)
        if self.omitted:
            message += _OMISSION_NOTE
        return message


def _named_user(value: Any) -> str:
    if not isinstance(value, dict):
        return "—"
    username = value.get("username") or value.get("login")
    name = value.get("name")
    email = value.get("email")
    parts = [part for part in (name, f"@{username}" if username else None) if part]
    if not parts and email:
        parts.append(email)
    return _clean(" · ".join(str(part) for part in parts), limit=300)


def build_deployment_notification(
    *,
    project: Any,
    payload: dict,
    event_name: str,
    branch: str,
    commit_sha: str,
    command_run_id: int,
) -> str:
    """Build a concise English deployment notification for Telegram."""
    builder = _MessageBuilder()
    repository = payload.get("repository") if isinstance(payload.get("repository"), dict) else {}
    sender = payload.get("sender") if isinstance(payload.get("sender"), dict) else {}
    pusher = payload.get("pusher") if isinstance(payload.get("pusher"), dict) else {}
    pull_request = payload.get("pull_request") if isinstance(payload.get("pull_request"), dict) else {}

    builder.add("🚀 DEPLOYMENT QUEUED")
    builder.field("📦", "Project", project.name, limit=200)
    builder.field("🗂️", "Repository", repository.get("full_name") or project.repository_url, limit=300)
    action = payload.get("action")
    builder.field("🔔", "Event", f"{project.provider.title()} {event_name}" + (f" · {action}" if action else ""), limit=180)
    builder.field("🌿", "Branch", branch, limit=200)
    sha = _clean(commit_sha or payload.get("after"), limit=64)
    head_commit = payload.get("head_commit")
    commit_message = head_commit.get("message") if isinstance(head_commit, dict) else None
    builder.field("🧬", "Commit", f"{sha[:8]} · {_clean(commit_message, limit=220)}" if commit_message else sha[:8], limit=240)

    if event_name == "pull_request":
        pull_request_title = f"#{pull_request.get('number', '—')} · {pull_request.get('title') or 'Untitled'}"
        if pull_request.get("merged") is True:
            pull_request_title += " · merged"
        builder.field("🔀", "Pull request", pull_request_title, limit=350)
        base = pull_request.get("base") if isinstance(pull_request.get("base"), dict) else {}
        head = pull_request.get("head") if isinstance(pull_request.get("head"), dict) else {}
        builder.field("🌱", "Changes", f"{head.get('ref') or '—'} → {base.get('ref') or branch}", limit=220)
        if pull_request.get("html_url"):
            builder.field("🔗", "Pull request", pull_request.get("html_url"), limit=350)
        actor = _named_user(pull_request.get("user"))
    else:
        commits = payload.get("commits") if isinstance(payload.get("commits"), list) else []
        if commits:
            builder.field("📚", "Commits", len(commits))
        actor = _named_user(sender) if sender else _named_user(pusher)

    if actor != "—":
        builder.field("👤", "By", actor, limit=180)
    builder.field("⚙️", "Run", f"#{command_run_id}", limit=40)
    return builder.finish()


def build_command_notification(*, category_name: str, project_name: str, run: Any, actor_name: str) -> str:
    """Build a concise English command-category result for Telegram."""
    results = [item for item in (run.command_results or []) if isinstance(item, dict)]
    successful = sum(item.get("status") == "success" for item in results)
    failed = sum(item.get("status") == "failed" for item in results)
    skipped = sum(item.get("status") == "skipped" for item in results)
    success = run.status == "success"
    builder = _MessageBuilder()
    builder.add("✅ COMMANDS SUCCEEDED" if success else "🚨 COMMANDS FAILED")
    builder.field("📁", "Category · project", f"{category_name} · {project_name}", limit=300)
    builder.field("🖥️", "Server", run.server_name or "—", limit=180)
    builder.field("📊", "Results", f"{successful} passed · {failed} failed · {skipped} skipped", limit=120)
    builder.field("👤", "By", actor_name or "Automation / webhook", limit=180)
    builder.field("🆔", "Run", f"#{run.id}")
    failed_results = [item for item in results if item.get("status") == "failed"]
    if failed_results:
        builder.add("\n❌ FAILED COMMANDS")
    for result in failed_results[:4]:
        name = result.get("name") or f"Command #{result.get('command_id') or '—'}"
        block = f"• {_clean(name, limit=180)}"
        server_name = result.get("server_name")
        if server_name and server_name != run.server_name:
            block += f" · {_clean(server_name, limit=100)}"
        if result.get("exit_code") is not None:
            block += f" · exit {_clean(result.get('exit_code'), limit=20)}"
        if result.get("error_message"):
            block += f"\n  ⚠️ {_clean(result.get('error_message'), limit=220)}"
        builder.add(block)
    if failed > 4:
        builder.add(f"… and {failed - 4} more failed command(s)")
    return builder.finish()
