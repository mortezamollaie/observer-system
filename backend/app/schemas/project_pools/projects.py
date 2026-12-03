"""Request and response models for the project pool project catalog."""

from datetime import datetime

from pydantic import BaseModel, Field, field_validator


class ProjectPayload(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    repository_id: int = Field(ge=1)

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Enter a project title.")
        return value


class ProjectPoolProjectResponse(BaseModel):
    id: int
    title: str
    repository_id: int
    repository_title: str
    repository_url: str
    created_at: datetime


class ProjectPageResponse(BaseModel):
    items: list[ProjectPoolProjectResponse]
    total: int
    page: int
    page_size: int
