"""Request model and allowed values for container database backup plans."""

import re
from typing import Literal

from pydantic import BaseModel, Field, field_validator

DATABASE_TYPES = ("postgresql", "mysql", "mariadb", "mongodb", "redis")


CONTAINER_ID_PATTERN = re.compile(r"^[a-fA-F0-9]{12,64}$")


BACKUP_NAME_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._ -]{0,119}$")


class BackupJobPayload(BaseModel):
    server_id: int = Field(gt=0)
    container_id: str = Field(min_length=12, max_length=64)
    database_type: Literal["postgresql", "mysql", "mariadb", "mongodb", "redis"]
    backup_name: str = Field(min_length=1, max_length=120)
    bucket_id: int = Field(gt=0)
    prefix: str = Field(default="", max_length=1024)
    schedule_hours: int = Field(ge=1, le=720)
    is_active: bool = True

    @field_validator("container_id")
    @classmethod
    def validate_container_id(cls, value: str) -> str:
        if not CONTAINER_ID_PATTERN.fullmatch(value):
            raise ValueError("Select a current Docker container")
        return value.lower()

    @field_validator("backup_name")
    @classmethod
    def validate_backup_name(cls, value: str) -> str:
        value = value.strip()
        if not BACKUP_NAME_PATTERN.fullmatch(value):
            raise ValueError("Use letters, numbers, spaces, dots, underscores, or hyphens")
        return value

    @field_validator("prefix")
    @classmethod
    def validate_prefix(cls, value: str) -> str:
        prefix = value.strip().strip("/")
        if ".." in prefix or "\\" in prefix or any(ord(char) < 32 for char in prefix):
            raise ValueError("Enter a valid S3 prefix")
        return prefix
