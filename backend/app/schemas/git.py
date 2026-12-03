"""Response and request models for the GitHub App integration."""

from datetime import datetime

from pydantic import BaseModel, Field


class GitConfigurationResponse(BaseModel):
    app_configured: bool
    installation_count: int
    missing_configuration: list[str]
    setup_url: str | None
    webhook_url: str | None
    installation_url: str | None


class GitInstallationCallback(BaseModel):
    installation_id: int = Field(gt=0, le=9_223_372_036_854_775_807)
    setup_action: str = Field(min_length=1, max_length=32)
    state: str = Field(min_length=20, max_length=256)


class GitRepositoryResponse(BaseModel):
    id: int
    repository_id: int
    installation_id: int
    account_login: str
    name: str
    full_name: str
    owner_login: str
    private: bool
    html_url: str
    default_branch: str
    description: str
    pushed_at: datetime | None


class GitPullRequestResponse(BaseModel):
    id: int
    repository: str
    repository_url: str
    number: int
    title: str
    state: str
    draft: bool
    author_login: str
    head_sha: str
    head_ref: str
    base_ref: str
    html_url: str
    last_action: str
    updated_at: datetime
    last_event_at: datetime


class GitPullRequestFileResponse(BaseModel):
    filename: str
    status: str
    additions: int
    deletions: int
    changes: int
    previous_filename: str | None
    patch: str | None


class GitPullRequestDetailResponse(GitPullRequestResponse):
    body: str
    additions: int
    deletions: int
    changed_files: int
    files: list[GitPullRequestFileResponse]
    page: int
    has_more: bool


class GitInstallUrlResponse(BaseModel):
    installation_url: str


class GitInstallationResult(BaseModel):
    installation_id: int
    account_login: str
    repository_count: int
