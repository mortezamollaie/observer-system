"""Models for a project's saved command steps, runs and deployments."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator


class ProjectDeployPayload(BaseModel):
    action: Literal["update", "redeploy"]
    method: Literal["compose", "commands"] = "compose"
    env_revision: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")


class ProjectCommandsPayload(BaseModel):
    commands: str = Field(min_length=1, max_length=20000)

    @field_validator("commands")
    @classmethod
    def validate_commands(cls, value: str) -> str:
        if not value.strip() or "\x00" in value:
            raise ValueError("Enter one or more commands.")
        return value


class ProjectCommandsDraftPayload(BaseModel):
    commands: str = Field(max_length=20000)

    @field_validator("commands")
    @classmethod
    def validate_commands(cls, value: str) -> str:
        if "\x00" in value:
            raise ValueError("Commands cannot contain null characters.")
        return value


class ProjectCommandStepPayload(BaseModel):
    id: str = Field(default="", max_length=64)
    name: str = Field(min_length=1, max_length=160)
    command_text: str = Field(min_length=1, max_length=10000)
    timeout_seconds: int = Field(default=1200, ge=1, le=1800)

    @field_validator("name", "command_text")
    @classmethod
    def normalize_step_text(cls, value: str) -> str:
        value = value.strip()
        if not value or "\x00" in value:
            raise ValueError("Each command step needs a name and a shell command.")
        return value


class ProjectCommandStepsPayload(BaseModel):
    steps: list[ProjectCommandStepPayload] = Field(max_length=50)

    @model_validator(mode="after")
    def validate_total_size(self):
        total = sum(len(step.command_text.encode("utf-8")) for step in self.steps)
        if total > 20000:
            raise ValueError("Project commands must not exceed 20 KB in total.")
        return self


class ProjectCommandsResponse(BaseModel):
    status: str
    exit_code: int
    output: str
    last_run_at: datetime | None = None
    run_id: int | None = None


class ProjectCommandRunItemResponse(BaseModel):
    id: int
    commands: str
    operation: str = "commands"
    deployment_method: str = ""
    status: str
    exit_code: int | None
    output: str
    created_at: datetime


class ProjectCommandRunHistoryResponse(BaseModel):
    items: list[ProjectCommandRunItemResponse]
    total: int
    page: int
    page_size: int


class ProjectCommandsStateResponse(BaseModel):
    commands_text: str
    command_steps: list[dict[str, str | int]] = Field(default_factory=list)
    last_status: str
    last_operation: str = "commands"
    last_exit_code: int | None
    last_output: str
    last_run_at: datetime | None
