"""Models for environment profiles, server build paths and environment creation."""

import re
import subprocess

from pydantic import BaseModel, Field, field_validator, model_validator


class ProjectPoolBuildPathPayload(BaseModel):
    build_path: str = Field(default="", max_length=1024)

    @field_validator("build_path")
    @classmethod
    def validate_build_path(cls, value: str) -> str:
        value = value.strip()
        if not value:
            return value
        if (not value.startswith("/") or value.startswith("//") or "\x00" in value
                or value == "/" or any(part in {".", ".."} for part in value.split("/"))):
            raise ValueError("Build path must be an absolute Linux directory below / without . or .. segments.")
        return value.rstrip("/")


def validate_shell_syntax(value: str, label: str) -> str:
    command = value.strip()
    if not command:
        return command
    try:
        result = subprocess.run(
            ["sh", "-n", "-c", command], capture_output=True, text=True,
            timeout=3, check=False,
        )
    except subprocess.TimeoutExpired as error:
        raise ValueError(f"{label} could not be validated in time.") from error
    if result.returncode:
        raise ValueError(f"{label} must use valid POSIX shell syntax.")
    return command


class ProfilePayload(BaseModel):
    dockerfile_path: str = Field(min_length=1, max_length=500)
    build_context: str = Field(default=".", min_length=1, max_length=500)
    app_port: int = Field(default=3000, ge=1, le=65535)
    start_command: str = Field(default="", max_length=4000)
    healthcheck_path: str = Field(default="/", min_length=1, max_length=500)
    seed_command: str = Field(default="", max_length=4000)
    uses_database: bool = True
    database_image: str = Field(default="postgres:16-alpine", min_length=1, max_length=200)
    database_name: str = Field(default="observer", min_length=1, max_length=63)
    database_user: str = Field(default="observer", min_length=1, max_length=63)
    database_password: str = Field(default="", max_length=256)
    clear_database_password: bool = False
    default_ttl_minutes: int = Field(default=480, ge=15, le=10080)
    max_ttl_minutes: int = Field(default=1440, ge=15, le=10080)
    cpu_limit: float = Field(default=1.0, ge=0.1, le=16)
    memory_limit_mb: int = Field(default=1024, ge=128, le=65536)
    git_token: str = Field(default="", max_length=2000)
    clear_git_token: bool = False
    allowed_user_ids: list[int] = Field(default_factory=list, max_length=1000)

    @field_validator("database_image")
    @classmethod
    def validate_image(cls, value: str) -> str:
        value = value.strip()
        if value and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/:@-]*", value):
            raise ValueError("Use a valid Docker image reference.")
        return value

    @field_validator("dockerfile_path", "build_context")
    @classmethod
    def validate_repo_path(cls, value: str) -> str:
        value = value.strip().replace("\\", "/")
        segments = value.split("/")
        if (value.startswith("/") or re.match(r"^[A-Za-z]:", value)
                or any(segment in {"", ".."} for segment in segments)
                or not re.fullmatch(r"[A-Za-z0-9._/-]+", value)):
            raise ValueError("Use a relative path inside the repository.")
        return value

    @field_validator("healthcheck_path")
    @classmethod
    def validate_health_path(cls, value: str) -> str:
        value = value.strip()
        if not value.startswith("/") or any(character.isspace() for character in value):
            raise ValueError("Health check path must start with / and contain no spaces.")
        return value

    @field_validator("database_name", "database_user")
    @classmethod
    def validate_database_identifier(cls, value: str) -> str:
        value = value.strip()
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,62}", value):
            raise ValueError("Database name and user must be valid PostgreSQL identifiers.")
        return value

    @field_validator("start_command", "seed_command")
    @classmethod
    def validate_commands(cls, value: str, info) -> str:
        label = "Start command" if info.field_name == "start_command" else "Seed command"
        return validate_shell_syntax(value, label)

    @model_validator(mode="after")
    def validate_ttls(self):
        if self.default_ttl_minutes > self.max_ttl_minutes:
            raise ValueError("Default lifetime cannot exceed maximum lifetime.")
        if self.uses_database and not self.database_image:
            raise ValueError("Choose a database image or disable the project database.")
        if self.seed_command.strip() and not self.uses_database:
            raise ValueError("A seed command requires the project database to be enabled.")
        if self.database_password and self.clear_database_password:
            raise ValueError("Set a database password or clear it, not both.")
        return self


class ProfileResponse(BaseModel):
    project_id: int
    dockerfile_path: str
    build_context: str
    app_port: int
    start_command: str
    healthcheck_path: str
    seed_command: str
    uses_database: bool
    database_image: str
    database_name: str
    database_user: str
    database_password_configured: bool
    default_ttl_minutes: int
    max_ttl_minutes: int
    cpu_limit: float
    memory_limit_mb: int
    git_token_configured: bool
    allowed_user_ids: list[int]


class EnvironmentCreatePayload(BaseModel):
    project_id: int = Field(gt=0)
    server_id: int = Field(gt=0)
    domain_id: int = Field(gt=0)
    branch: str = Field(min_length=1, max_length=255)
    ttl_minutes: int = Field(ge=15, le=10080)
    idempotency_key: str = Field(min_length=16, max_length=64)

    @field_validator("branch")
    @classmethod
    def validate_branch(cls, value: str) -> str:
        value = value.strip()
        if value.startswith("refs/heads/"):
            value = value.removeprefix("refs/heads/")
        invalid = (not value or value.startswith("/") or value.endswith(("/", ".")) or ".." in value
                   or "@{" in value or "//" in value
                   or any(character.isspace() or ord(character) < 32 for character in value)
                   or any(character in value for character in "~^:?*[\\"))
        if invalid:
            raise ValueError("Enter a valid Git branch name.")
        return value
