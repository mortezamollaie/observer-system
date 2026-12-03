"""Request models for command folders."""

from pydantic import BaseModel, Field, field_validator


class FolderRename(BaseModel):
    name: str = Field(min_length=1, max_length=120)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        value = value.strip()
        if not value or any(ord(c) < 32 or ord(c) == 127 for c in value):
            raise ValueError("Folder name cannot be blank or contain control characters")
        return value


class FolderCreate(FolderRename):
    parent_id: int | None = Field(default=None, gt=0)


class ProjectFolderUpdate(BaseModel):
    folder_id: int | None = Field(gt=0)
