"""Normalization of Git repository URLs used to match webhook deliveries to rules."""

from urllib.parse import urlsplit


def normalize_repository_url(value: str) -> str:
    raw = value.strip()
    try:
        parsed = urlsplit(raw)
        hostname = parsed.hostname
        parsed.port  # Validate any explicit port.
    except ValueError:
        raise ValueError("Enter a valid repository URL") from None
    if (
        parsed.scheme.lower() != "https"
        or not hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("Repository URL must be an HTTPS URL without credentials, query, or fragment")

    path = parsed.path.strip("/")
    if path.lower().endswith(".git"):
        path = path[:-4]
    parts = [part for part in path.split("/") if part]
    if len(parts) < 2 or any(part in {".", ".."} for part in parts):
        raise ValueError("Enter a repository URL that includes its owner or group and repository name")
    host = hostname.lower()
    if parsed.port:
        host = f"{host}:{parsed.port}"
    return f"https://{host}/{'/'.join(parts).lower()}"


def normalize_payload_repository(value: str | None) -> str | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        return normalize_repository_url(value)
    except ValueError:
        return None
