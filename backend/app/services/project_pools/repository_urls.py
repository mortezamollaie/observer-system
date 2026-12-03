"""Redaction of credentials embedded in repository URLs."""

from urllib.parse import urlsplit, urlunsplit


def public_repository_url(url: str) -> str:
    """Return a repository URL without credentials embedded in it.

    Private build-folder repositories may carry a token in the URL; it is kept for
    cloning but never shown outside the administrator's repository settings.
    """
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        return ""
    if not parts.username and not parts.password:
        return url
    host = parts.hostname or ""
    if ":" in host:
        host = f"[{host}]"
    netloc = f"{host}:{port}" if port else host
    return urlunsplit((parts.scheme, netloc, parts.path, parts.query, parts.fragment))
