"""Request and response models for sign-in and the current user."""

from pydantic import BaseModel, Field


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=1, max_length=256)


class UserResponse(BaseModel):
    id: int
    full_name: str
    email: str
    is_admin: bool
    is_active: bool
    server_group_roles: list[dict] = Field(default_factory=list)
    feature_permissions: dict[str, list[str]] = Field(default_factory=dict)


class LoginResponse(BaseModel):
    user: UserResponse
