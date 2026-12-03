"""Request models for server groups and their memberships."""

from pydantic import BaseModel, Field, field_validator

from app.services.access.servers import ROLE_LEVELS


class GroupPayload(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=2000)
    ssh_username: str = Field(default="", max_length=120)
    ssh_port: int | None = Field(default=None, ge=1, le=65535)
    ssh_private_key: str | None = Field(default=None, min_length=32, max_length=16000)


class MembershipPayload(BaseModel):
    role: str

    @field_validator("role")
    @classmethod
    def validate_role(cls, value: str) -> str:
        if value not in ROLE_LEVELS:
            raise ValueError("Role must be viewer, operator, or maintainer")
        return value
