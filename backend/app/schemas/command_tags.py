"""Request models for command tags."""

from pydantic import BaseModel, Field, field_validator


class CommandTagCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        value = value.strip()
        if not value or any(ord(character) < 32 or ord(character) == 127 for character in value):
            raise ValueError("Tag name cannot be blank or contain control characters")
        return value
