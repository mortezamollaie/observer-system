"""Request models for Auto Deploy rules."""

from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.services.deployments.repositories import normalize_repository_url


class AutoDeploymentPayload(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    provider: Literal["github", "gitea"]
    repository_url: str = Field(min_length=8, max_length=500)
    branch: str = Field(min_length=1, max_length=255)
    trigger_event: Literal["push", "merge", "both"]
    command_project_id: int = Field(gt=0)
    command_id: int | None = Field(default=None, gt=0)
    is_active: bool = True

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Enter a project name")
        return value

    @field_validator("repository_url")
    @classmethod
    def validate_repository_url(cls, value: str) -> str:
        return normalize_repository_url(value)

    @field_validator("branch")
    @classmethod
    def validate_branch(cls, value: str) -> str:
        branch = value.strip()
        if branch.startswith("refs/heads/"):
            branch = branch[len("refs/heads/"):]
        invalid = any(character.isspace() or ord(character) < 32 for character in branch)
        invalid = invalid or any(character in branch for character in "~^:?*[\\")
        invalid = invalid or ".." in branch or "@{" in branch or "//" in branch or branch == "@"
        invalid = invalid or branch.startswith("/") or branch.endswith(("/", "."))
        invalid = invalid or any(part.startswith(".") or part.endswith(".lock") for part in branch.split("/"))
        if not branch or invalid:
            raise ValueError("Enter a valid Git branch name, such as main or release/1.2")
        return branch


class AutoDeploymentStatusUpdate(BaseModel):
    is_active: bool
