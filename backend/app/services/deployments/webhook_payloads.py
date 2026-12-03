"""GitHub and Gitea webhook signature checks and payload parsing."""

import hashlib
import hmac
from urllib.parse import parse_qs, urlsplit

from fastapi import Request

from app.core.crypto import decrypt_credential
from app.db.models.deployments import AutoDeploymentProject
from app.services.deployments.repositories import normalize_payload_repository


def verify_signature(project: AutoDeploymentProject, request: Request, body: bytes) -> bool:
    secret = decrypt_credential(project.webhook_secret_encrypted)
    digest = hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()
    if project.provider == "github":
        supplied = request.headers.get("x-hub-signature-256", "")
        expected = f"sha256={digest}"
    else:
        supplied = request.headers.get("x-gitea-signature", "")
        expected = digest
    return bool(supplied) and hmac.compare_digest(expected, supplied)


WEBHOOK_MEDIA_TYPES = {"application/json", "application/x-www-form-urlencoded"}


def webhook_json_text(body: bytes, media_type: str) -> str:
    """Return the JSON document from a webhook body.

    GitHub's default form encoding sends it as the `payload` field. The signature
    covers the raw body, so this runs only after the signature was verified.
    """
    if media_type == "application/x-www-form-urlencoded":
        values = parse_qs(body.decode("ascii"), keep_blank_values=True).get("payload", [])
        return values[0] if len(values) == 1 else ""
    return body.decode("utf-8")


def payload_branch_and_commit(event_name: str, payload: dict) -> tuple[str, str, bool]:
    if event_name == "push":
        ref = payload.get("ref", "")
        branch = ref[len("refs/heads/"):] if isinstance(ref, str) and ref.startswith("refs/heads/") else ""
        commit_sha = payload.get("after", "")
        should_trigger = bool(branch) and payload.get("deleted") is not True
        return branch, commit_sha if isinstance(commit_sha, str) else "", should_trigger

    if event_name == "pull_request":
        pull_request = payload.get("pull_request")
        if not isinstance(pull_request, dict):
            return "", "", False
        base = pull_request.get("base")
        head = pull_request.get("head")
        branch = base.get("ref", "") if isinstance(base, dict) else ""
        commit_sha = pull_request.get("merge_commit_sha")
        if not commit_sha and isinstance(head, dict):
            commit_sha = head.get("sha", "")
        should_trigger = payload.get("action") == "closed" and pull_request.get("merged") is True
        return branch if isinstance(branch, str) else "", commit_sha if isinstance(commit_sha, str) else "", should_trigger

    return "", "", False


def repository_matches(project: AutoDeploymentProject, repository: object) -> bool:
    if not isinstance(repository, dict):
        return False
    for key in ("html_url", "clone_url", "ssh_url"):
        candidate = normalize_payload_repository(repository.get(key))
        if candidate:
            return candidate == project.repository_url
    full_name = repository.get("full_name")
    if isinstance(full_name, str):
        expected_path = urlsplit(project.repository_url).path.strip("/").lower()
        return full_name.strip("/").lower().removesuffix(".git") == expected_path
    return False
