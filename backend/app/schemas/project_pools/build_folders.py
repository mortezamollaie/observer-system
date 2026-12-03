"""Models for project build folders: creation, listing, source pull, build state, files and ports."""

from datetime import datetime

from pydantic import BaseModel, Field, field_validator


class BuildFolderPayload(BaseModel):
    server_id: int = Field(ge=1)
    repository_id: int = Field(ge=1)
    project_name: str = Field(min_length=1, max_length=160)


class BuildFolderResponse(BaseModel):
    public_id: str
    server_id: int
    repository_id: int
    project_name: str
    folder_path: str
    status: str
    created_at: datetime


class BuildFolderListItemResponse(BuildFolderResponse):
    repository_title: str
    repository_url: str
    server_name: str
    server_address: str
    assigned_domain: str | None
    owner_user_id: int | None
    owner_name: str
    owner_email: str
    current_step: int
    progress_label: str
    folder_deleted: bool
    cleaned_at: datetime | None
    can_continue: bool
    can_manage: bool = False


class BuildFolderPageResponse(BaseModel):
    items: list[BuildFolderListItemResponse]
    total: int
    page: int
    page_size: int


class RepositoryAccessCheckResponse(BaseModel):
    status: str
    repository_title: str
    message: str


class BuildStateResponse(BaseModel):
    folder_path: str
    branch_name: str
    commit_sha: str = ""
    pulled_at: datetime | None
    env_source_file: str
    env_confirmed_at: datetime | None
    env_templates: list[str] = Field(default_factory=list)
    env_content: str = ""
    env_revision: str | None = None
    env_state_error: str = ""
    pull_status: str = ""
    pull_log: str = ""
    pull_attempted_at: datetime | None = None
    detected_ports: list[dict[str, str | int]] = Field(default_factory=list)
    ports_checked_at: datetime | None = None
    port_scan_warning: str = ""
    commands_text: str = ""
    command_steps: list[dict[str, str | int]] = Field(default_factory=list)
    commands_last_status: str = ""
    commands_last_operation: str = "commands"
    commands_last_exit_code: int | None = None
    commands_last_output: str = ""
    commands_last_run_at: datetime | None = None


class BranchPullPayload(BaseModel):
    branch: str = Field(min_length=1, max_length=255)

    @field_validator("branch")
    @classmethod
    def normalize_branch(cls, value: str) -> str:
        value = value.strip()
        if not value or value.startswith("-") or any(ord(char) < 32 for char in value):
            raise ValueError("Enter a valid Git branch name.")
        return value


class BranchPullResponse(BaseModel):
    branch: str
    commit_sha: str
    env_templates: list[str]
    pull_status: str = "success"
    pull_log: str = ""
    env_state_error: str = ""
    env_revision: str | None = None


class EnvTemplatePayload(BaseModel):
    filename: str = Field(min_length=1, max_length=255)


class EnvTemplateResponse(BaseModel):
    filename: str
    content: str
    env_revision: str = ""


class EnvFilePayload(BaseModel):
    source_file: str = Field(default="", max_length=255)
    content: str = Field(max_length=65536)
    expected_revision: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")


class ProjectPortsScanResponse(BaseModel):
    detected_ports: list[dict[str, str | int]]
    ports_checked_at: datetime
    port_scan_warning: str = ""


class ProjectFileEntry(BaseModel):
    name: str
    type: str
    size: int
    modified_at: int


class ProjectFilesResponse(BaseModel):
    path: str
    entries: list[ProjectFileEntry]
    truncated: bool
