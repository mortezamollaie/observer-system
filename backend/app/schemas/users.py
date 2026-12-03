"""Request and response models for managing users and their permissions."""

from datetime import datetime

from pydantic import BaseModel, Field, field_validator


class UserCreate(BaseModel):
    full_name: str = Field(min_length=1, max_length=120)
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=16, max_length=256)
    is_admin: bool = False
    is_active: bool = True


class UserUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=120)
    email: str | None = Field(default=None, min_length=3, max_length=320)
    is_active: bool | None = None


class UserPasswordUpdate(BaseModel):
    password: str = Field(min_length=16, max_length=256)


class UserFeaturePermissionsUpdate(BaseModel):
    commands: list[str] = Field(default_factory=list, max_length=20000)
    deployments: list[str] = Field(default_factory=list, max_length=20000)
    containers: list[str] = Field(default_factory=list, max_length=20000)

    @field_validator("*")
    @classmethod
    def normalize_resource_ids(cls, values: list[str]) -> list[str]:
        normalized = [value.strip() for value in values]
        if any(not value or value == "*" for value in normalized):
            raise ValueError("Select specific items for each permission")
        return list(dict.fromkeys(normalized))


class ManagedUserResponse(BaseModel):
    id: int
    full_name: str
    email: str
    is_admin: bool
    is_active: bool
    created_at: datetime
    feature_permissions: dict[str, list[str]]


class PermissionOption(BaseModel):
    id: str
    label: str
    detail: str = ""


class ManagedUsersPageResponse(BaseModel):
    items: list[ManagedUserResponse]
    total: int
    page: int
    page_size: int
