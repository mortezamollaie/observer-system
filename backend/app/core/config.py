"""Runtime settings loaded from environment variables and the .env file."""

from functools import lru_cache
from urllib.parse import urlsplit

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration loaded from environment variables."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    project_media_dir: str = "/var/lib/observer/project-logos"
    app_env: str = "development"
    secret_key: str = "change-me-in-production"
    frontend_origin: str = "http://localhost:3000"
    observer_public_url: str = ""
    github_app_id: str = ""
    github_app_slug: str = ""
    github_app_private_key: str = Field(default="", repr=False)
    github_app_webhook_secret: str = Field(default="", repr=False)
    access_token_expire_minutes: int = 60
    credential_encryption_key: str = ""
    server_check_interval_minutes: int = Field(default=1, ge=1, le=1440)
    alert_webhook_url: str = ""
    database_url: str = "postgresql+psycopg://backup_observer:change-me@postgres:5432/backup_observer"

    admin_email: str = ""
    admin_password: str = ""
    admin_name: str = "System Administrator"

    s3_endpoint_url: str | None = None
    s3_region: str = "us-east-1"
    s3_bucket: str = ""
    s3_access_key_id: str = ""
    s3_secret_access_key: str = ""

    @property
    def normalized_observer_public_url(self) -> str | None:
        value = self.observer_public_url.strip().rstrip("/")
        if not value or any(character.isspace() or character == "\\" for character in value):
            return None
        try:
            parsed = urlsplit(value)
            _ = parsed.port
        except ValueError:
            return None
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password:
            return None
        if parsed.path not in {"", "/"} or parsed.query or parsed.fragment:
            return None
        return value


@lru_cache
def get_settings() -> Settings:
    return Settings()
