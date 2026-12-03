"""Request and response models for project pool repositories."""

from datetime import datetime

from pydantic import AnyHttpUrl, BaseModel, Field, field_validator


class RepositoryPayload(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    url: AnyHttpUrl

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Enter a repository title.")
        return value


class RepositoryResponse(BaseModel):
    id: int
    title: str
    url: str
    created_at: datetime


class RepositoryPageResponse(BaseModel):
    items: list[RepositoryResponse]
    total: int
    page: int
    page_size: int


class RepositoryOptionResponse(BaseModel):
    id: int
    title: str
    url: str
