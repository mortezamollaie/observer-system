"""Settings checks that must pass before the API accepts traffic."""

from app.core.config import Settings
from app.core.crypto import get_fernet

# Values from .env.example are public, so an install that kept them would have a known
# admin password or signing key even though they pass the length checks.
PLACEHOLDER_PREFIXES = ("replace-with-", "change-me", "generate-a-")


def is_placeholder(value: str) -> bool:
    return value.strip().lower().startswith(PLACEHOLDER_PREFIXES)


def validate_startup_settings(settings: Settings) -> None:
    """Refuse to start with missing, weak or example secrets."""
    if not settings.admin_email or not settings.admin_password:
        raise RuntimeError("ADMIN_EMAIL and ADMIN_PASSWORD must be configured before startup")
    if len(settings.admin_password) < 16 or is_placeholder(settings.admin_password):
        raise RuntimeError("ADMIN_PASSWORD must be your own value of at least 16 characters, not the example")
    if (
        not settings.secret_key
        or len(settings.secret_key) < 32
        or settings.secret_key == "change-me-in-production"
        or is_placeholder(settings.secret_key)
    ):
        raise RuntimeError("SECRET_KEY must be configured with a strong random value (32+ characters) before startup")
    if "replace-with-" in settings.database_url or ":change-me@" in settings.database_url:
        raise RuntimeError("Set your own PostgreSQL password in POSTGRES_PASSWORD and DATABASE_URL before startup")
    if not 5 <= settings.access_token_expire_minutes <= 60:
        raise RuntimeError("ACCESS_TOKEN_EXPIRE_MINUTES must be between 5 and 60")
    get_fernet()
