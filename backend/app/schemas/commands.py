"""Request models for command projects, their steps, configuration and runs."""

import re
from pathlib import PurePosixPath
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.services.commands.templates import command_variable_names, project_variable_names

_CONTROL_CHARACTERS = re.compile(r"[\x00-\x1f\x7f]")


class CommandCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=2000)
    command_text: str = Field(min_length=1, max_length=10000)
    timeout_seconds: int = Field(default=1200, ge=1, le=1200)

    @field_validator("command_text")
    @classmethod
    def validate_command_text(cls, value: str) -> str:
        if not value.strip() or "\x00" in value:
            raise ValueError("Command cannot be blank or contain a null byte")
        value = value.strip()
        command_variable_names(value)
        return value

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Command name cannot be blank")
        return value


class CommandReplacement(CommandCreate):
    id: int | None = Field(default=None, gt=0)
    server_id: int | None = Field(default=None, gt=0)
    working_directory: str | None = Field(default=None, min_length=1, max_length=2000)

    @field_validator("working_directory")
    @classmethod
    def validate_step_working_directory(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if _CONTROL_CHARACTERS.search(value) or not PurePosixPath(value).is_absolute():
            raise ValueError("Working directory must be an absolute Linux path")
        return value


class MultiServerCommandCreate(CommandCreate):
    server_id: int = Field(gt=0)
    working_directory: str = Field(min_length=1, max_length=2000)

    @field_validator("working_directory")
    @classmethod
    def validate_step_working_directory(cls, value: str) -> str:
        value = value.strip()
        if _CONTROL_CHARACTERS.search(value) or not PurePosixPath(value).is_absolute():
            raise ValueError("Working directory must be an absolute Linux path")
        return value


class MultiServerCommandProjectCreate(BaseModel):
    folder_id: int | None = Field(default=None, gt=0)
    tag_id: int | None = Field(default=None, gt=0)
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=2000)
    commands: list[MultiServerCommandCreate] = Field(min_length=1, max_length=50)

    @field_validator("commands")
    @classmethod
    def validate_project_variables(cls, commands: list[MultiServerCommandCreate]) -> list[MultiServerCommandCreate]:
        project_variable_names([command.command_text for command in commands])
        return commands


class CommandProjectCreate(BaseModel):
    folder_id: int | None = Field(default=None, gt=0)
    server_id: int = Field(gt=0)
    tag_id: int | None = Field(default=None, gt=0)
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=2000)
    working_directory: str = Field(min_length=1, max_length=2000)
    commands: list[CommandCreate] = Field(default_factory=list, max_length=50)

    @field_validator("commands")
    @classmethod
    def validate_project_variables(cls, commands: list[CommandCreate]) -> list[CommandCreate]:
        project_variable_names([command.command_text for command in commands])
        return commands

    @field_validator("working_directory")
    @classmethod
    def validate_working_directory(cls, value: str) -> str:
        value = value.strip()
        if _CONTROL_CHARACTERS.search(value) or not PurePosixPath(value).is_absolute():
            raise ValueError("Working directory must be an absolute Linux path")
        return value


class CommandProjectUpdate(BaseModel):
    tag_id: int | None = Field(default=None, gt=0)
    name: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    working_directory: str | None = Field(default=None, min_length=1, max_length=2000)

    @field_validator("working_directory")
    @classmethod
    def validate_working_directory(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if _CONTROL_CHARACTERS.search(value) or not PurePosixPath(value).is_absolute():
            raise ValueError("Working directory must be an absolute Linux path")
        return value


class CommandProjectConfiguration(BaseModel):
    server_id: int | None = Field(default=None, gt=0)
    tag_id: int | None = Field(default=None, gt=0)
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=2000)
    working_directory: str = Field(min_length=1, max_length=2000)
    commands: list[CommandReplacement] = Field(min_length=1, max_length=50)

    @field_validator("commands")
    @classmethod
    def validate_project_variables(cls, commands: list[CommandReplacement]) -> list[CommandReplacement]:
        project_variable_names([command.command_text for command in commands])
        return commands

    @field_validator("working_directory")
    @classmethod
    def validate_working_directory(cls, value: str) -> str:
        value = value.strip()
        if _CONTROL_CHARACTERS.search(value) or not PurePosixPath(value).is_absolute():
            raise ValueError("Working directory must be an absolute Linux path")
        return value


class CommandProjectConversion(BaseModel):
    target_type: Literal["SSC", "MSC"]


class CommandUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    command_text: str | None = Field(default=None, min_length=1, max_length=10000)
    timeout_seconds: int | None = Field(default=None, ge=1, le=1200)

    @field_validator("command_text")
    @classmethod
    def validate_command_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if not value.strip() or "\x00" in value:
            raise ValueError("Command cannot be blank or contain a null byte")
        value = value.strip()
        command_variable_names(value)
        return value


class CommandRunRequest(BaseModel):
    variables: dict[str, str] = Field(default_factory=dict, max_length=100)

    @field_validator("variables")
    @classmethod
    def validate_variable_values(cls, values: dict[str, str]) -> dict[str, str]:
        for name, value in values.items():
            if not name or len(name) > 128:
                raise ValueError("Command variable names must contain 1 to 128 characters")
            if len(value) > 4096:
                raise ValueError(f"The value for {name} must be 4096 characters or fewer")
            if "\x00" in value:
                raise ValueError(f"The value for {name} cannot contain a null byte")
        return values


class CommandOrder(BaseModel):
    command_ids: list[int] = Field(min_length=1, max_length=50)
