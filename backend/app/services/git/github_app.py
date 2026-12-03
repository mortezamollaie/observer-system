"""GitHub App authentication and installation repository synchronization."""

from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote, urlsplit

import httpx
import jwt
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.models.github import (
    GitHubInstallation,
    GitHubPullRequest,
    GitHubRepository,
    GitHubRepositoryExclusion,
)

GITHUB_API_URL = "https://api.github.com"


GITHUB_API_VERSION = "2022-11-28"


class GitHubAppError(Exception):
    """A safe-to-display error from GitHub App authentication or API calls."""


def create_app_jwt() -> str:
    settings = get_settings()
    try:
        app_id = int(settings.github_app_id.strip())
    except (TypeError, ValueError):
        raise GitHubAppError("GITHUB_APP_ID must be a numeric GitHub App ID") from None

    private_key = settings.github_app_private_key.strip().replace("\\n", "\n")
    if not private_key:
        raise GitHubAppError("GitHub App private key is not configured")

    now = int(datetime.now(timezone.utc).timestamp())
    try:
        token = jwt.encode(
            {"iat": now - 60, "exp": now + 540, "iss": str(app_id)},
            private_key,
            algorithm="RS256",
        )
    except (ValueError, TypeError, jwt.PyJWTError):
        raise GitHubAppError("GitHub App private key could not be loaded") from None
    return token


async def _github_request(
    client: httpx.AsyncClient,
    method: str,
    url: str,
    *,
    token: str,
    json_body: dict[str, Any] | None = None,
    params: dict[str, Any] | None = None,
) -> httpx.Response:
    headers = {
        "Accept": "application/vnd.github+json",
        "Authorization": f"Bearer {token}",
        "X-GitHub-Api-Version": GITHUB_API_VERSION,
    }
    try:
        response = await client.request(method, url, headers=headers, json=json_body, params=params)
    except httpx.RequestError:
        raise GitHubAppError("Could not reach the GitHub API") from None
    if response.status_code >= 400:
        raise GitHubAppError(f"GitHub API returned HTTP {response.status_code}")
    return response


async def _create_installation_access_token(
    client: httpx.AsyncClient,
    installation_id: int,
    app_jwt: str,
) -> str:
    response = await _github_request(
        client,
        "POST",
        f"{GITHUB_API_URL}/app/installations/{installation_id}/access_tokens",
        token=app_jwt,
        json_body={},
    )
    try:
        token = response.json().get("token")
    except (ValueError, AttributeError):
        token = None
    if not isinstance(token, str) or not token:
        raise GitHubAppError("GitHub did not return an installation token")
    return token


async def fetch_installation_bundle(installation_id: int) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Verify an installation with the App JWT, mint a token, and read its repositories."""
    app_jwt = create_app_jwt()
    timeout = httpx.Timeout(20.0, connect=8.0)

    async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
        installation_response = await _github_request(
            client,
            "GET",
            f"{GITHUB_API_URL}/app/installations/{installation_id}",
            token=app_jwt,
        )
        try:
            installation = installation_response.json()
        except ValueError:
            raise GitHubAppError("GitHub returned an invalid installation response") from None
        if not isinstance(installation, dict) or int(installation.get("id") or 0) != installation_id:
            raise GitHubAppError("GitHub did not confirm this installation")

        installation_token = await _create_installation_access_token(
            client, installation_id, app_jwt
        )

        repositories: list[dict[str, Any]] = []
        next_url: str | None = f"{GITHUB_API_URL}/installation/repositories"
        params: dict[str, Any] | None = {"per_page": 100, "page": 1}
        while next_url:
            response = await _github_request(
                client,
                "GET",
                next_url,
                token=installation_token,
                params=params,
            )
            try:
                payload = response.json()
            except ValueError:
                raise GitHubAppError("GitHub returned an invalid repository response") from None
            page_repositories = payload.get("repositories") if isinstance(payload, dict) else None
            if not isinstance(page_repositories, list):
                raise GitHubAppError("GitHub returned an invalid repository list")
            repositories.extend(repository for repository in page_repositories if isinstance(repository, dict))

            next_link = response.links.get("next", {}).get("url")
            if next_link:
                parsed = urlsplit(next_link)
                if parsed.scheme != "https" or parsed.hostname != "api.github.com":
                    raise GitHubAppError("GitHub returned an invalid pagination URL")
                next_url = next_link
                params = None
            else:
                next_url = None

    return installation, repositories


async def fetch_pull_request_detail(
    installation_id: int,
    repository_full_name: str,
    pull_request_number: int,
    page: int = 1,
) -> tuple[dict[str, Any], list[dict[str, Any]], bool]:
    """Fetch one page of pull request metadata and changed files using its App installation."""
    owner, separator, repository = repository_full_name.partition("/")
    if not separator or not owner or not repository or "/" in repository:
        raise GitHubAppError("Repository information is invalid")

    app_jwt = create_app_jwt()
    timeout = httpx.Timeout(20.0, connect=8.0)
    owner_path = quote(owner, safe="")
    repository_path = quote(repository, safe="")
    pull_request_url = (
        f"{GITHUB_API_URL}/repos/{owner_path}/{repository_path}"
        f"/pulls/{pull_request_number}"
    )
    files_url = f"{pull_request_url}/files"

    async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
        installation_token = await _create_installation_access_token(
            client, installation_id, app_jwt
        )
        pull_request_response = await _github_request(
            client, "GET", pull_request_url, token=installation_token
        )
        try:
            pull_request_data = pull_request_response.json()
        except ValueError:
            raise GitHubAppError("GitHub returned an invalid pull request response") from None
        if not isinstance(pull_request_data, dict):
            raise GitHubAppError("GitHub returned an invalid pull request response")

        files_response = await _github_request(
            client,
            "GET",
            files_url,
            token=installation_token,
            params={"per_page": 50, "page": page},
        )
        try:
            files_data = files_response.json()
        except ValueError:
            raise GitHubAppError("GitHub returned an invalid pull request file list") from None
        if not isinstance(files_data, list) or any(not isinstance(item, dict) for item in files_data):
            raise GitHubAppError("GitHub returned an invalid pull request file list")

    return pull_request_data, files_data, bool(files_response.links.get("next"))


def _github_datetime(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def sync_installation(
    database: Session,
    installation_id: int,
    installation_data: dict[str, Any],
    repositories: list[dict[str, Any]],
    created_by_user_id: int | None = None,
    repositories_added_ids: set[int] | None = None,
) -> GitHubInstallation:
    account = installation_data.get("account")
    if not isinstance(account, dict) or not account.get("id") or not account.get("login"):
        raise GitHubAppError("GitHub returned incomplete account information")

    installation = database.scalar(
        select(GitHubInstallation)
        .where(GitHubInstallation.installation_id == installation_id)
        .with_for_update()
    )
    if installation is None:
        installation = GitHubInstallation(
            installation_id=installation_id,
            account_id=int(account["id"]),
            account_login=str(account["login"])[:255],
            account_type=str(account.get("type") or "")[:40],
            repository_selection=str(installation_data.get("repository_selection") or "selected")[:24],
            created_by_user_id=created_by_user_id,
        )
        database.add(installation)
        database.flush()
    else:
        installation.account_id = int(account["id"])
        installation.account_login = str(account["login"])[:255]
        installation.account_type = str(account.get("type") or "")[:40]
        installation.repository_selection = str(installation_data.get("repository_selection") or "selected")[:24]
        installation.suspended_at = _github_datetime(installation_data.get("suspended_at"))
        if installation.created_by_user_id is None and created_by_user_id is not None:
            installation.created_by_user_id = created_by_user_id

    if repositories_added_ids:
        database.execute(
            delete(GitHubRepositoryExclusion).where(
                GitHubRepositoryExclusion.installation_record_id == installation.id,
                GitHubRepositoryExclusion.repository_id.in_(repositories_added_ids),
            )
        )
    excluded_ids = set(database.scalars(
        select(GitHubRepositoryExclusion.repository_id).where(
            GitHubRepositoryExclusion.installation_record_id == installation.id
        )
    ).all())
    repositories_by_id = {
        repository.repository_id: repository
        for repository in database.scalars(
            select(GitHubRepository).where(
                GitHubRepository.installation_record_id == installation.id
            )
        ).all()
    }
    received_ids: set[int] = set()
    for item in repositories:
        remote_id = item.get("id")
        owner = item.get("owner") if isinstance(item.get("owner"), dict) else {}
        full_name = item.get("full_name")
        if not isinstance(remote_id, int) or not isinstance(full_name, str) or not full_name:
            continue
        if remote_id in excluded_ids:
            continue
        received_ids.add(remote_id)
        repository = repositories_by_id.get(remote_id)
        if repository is None:
            repository = GitHubRepository(
                installation_record_id=installation.id,
                repository_id=remote_id,
                name=str(item.get("name") or full_name.rsplit("/", 1)[-1])[:255],
                full_name=full_name[:512],
            )
            database.add(repository)
        repository.name = str(item.get("name") or full_name.rsplit("/", 1)[-1])[:255]
        repository.full_name = full_name[:512]
        repository.owner_login = str(owner.get("login") or "")[:255]
        repository.private = bool(item.get("private"))
        repository.html_url = str(item.get("html_url") or "")[:1000]
        repository.default_branch = str(item.get("default_branch") or "")[:255]
        repository.description = str(item.get("description") or "")
        repository.pushed_at = _github_datetime(item.get("pushed_at"))

    for remote_id, repository in repositories_by_id.items():
        if remote_id not in received_ids:
            database.delete(repository)

    installation.suspended_at = _github_datetime(installation_data.get("suspended_at"))
    return installation


def sync_pull_request(
    database: Session,
    installation_id: int,
    repository_data: dict[str, Any],
    pull_request_data: dict[str, Any],
    action: str,
) -> GitHubPullRequest | None:
    """Store the latest state for a pull request belonging to a connected installation."""
    repository_id = repository_data.get("id")
    number = pull_request_data.get("number")
    if not isinstance(repository_id, int) or repository_id <= 0:
        return None
    if not isinstance(number, int) or number <= 0:
        return None

    installation = database.scalar(
        select(GitHubInstallation).where(
            GitHubInstallation.installation_id == installation_id,
            GitHubInstallation.suspended_at.is_(None),
        )
    )
    if installation is None:
        return None
    repository = database.scalar(
        select(GitHubRepository).where(
            GitHubRepository.installation_record_id == installation.id,
            GitHubRepository.repository_id == repository_id,
        )
    )
    if repository is None:
        return None

    pull_request = database.scalar(
        select(GitHubPullRequest)
        .where(
            GitHubPullRequest.repository_record_id == repository.id,
            GitHubPullRequest.number == number,
        )
        .with_for_update()
    )
    if pull_request is None:
        pull_request = GitHubPullRequest(
            repository_record_id=repository.id,
            number=number,
        )
        database.add(pull_request)

    author = pull_request_data.get("user") if isinstance(pull_request_data.get("user"), dict) else {}
    head = pull_request_data.get("head") if isinstance(pull_request_data.get("head"), dict) else {}
    base = pull_request_data.get("base") if isinstance(pull_request_data.get("base"), dict) else {}
    merged = bool(pull_request_data.get("merged"))
    remote_state = str(pull_request_data.get("state") or "open").lower()
    pull_request.title = str(pull_request_data.get("title") or "")[:500]
    pull_request.state = "merged" if merged else ("closed" if remote_state == "closed" else "open")
    pull_request.draft = bool(pull_request_data.get("draft"))
    pull_request.author_login = str(author.get("login") or "")[:255]
    pull_request.head_sha = str(head.get("sha") or "")[:64]
    pull_request.head_ref = str(head.get("ref") or "")[:255]
    pull_request.base_ref = str(base.get("ref") or "")[:255]
    pull_request.html_url = str(pull_request_data.get("html_url") or "")[:1000]
    pull_request.last_action = str(action or "")[:40]
    pull_request.updated_at = _github_datetime(pull_request_data.get("updated_at")) or datetime.now(timezone.utc)
    pull_request.last_event_at = datetime.now(timezone.utc)
    return pull_request


def remove_installation(database: Session, installation_id: int) -> None:
    installation = database.scalar(
        select(GitHubInstallation).where(GitHubInstallation.installation_id == installation_id)
    )
    if installation is not None:
        database.delete(installation)
