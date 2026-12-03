"""Request and response models for project pool domains."""

import re
from datetime import datetime

from pydantic import BaseModel, Field, field_validator


class DomainPayload(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    domain: str = Field(min_length=1, max_length=253)
    server_id: int = Field(ge=1)
    is_active: bool = True
    is_consumed: bool = False

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Enter a domain title.")
        return value

    @field_validator("domain")
    @classmethod
    def normalize_domain(cls, value: str) -> str:
        value = value.strip().rstrip(".")
        if not value:
            raise ValueError("Enter a domain name.")
        try:
            ascii_domain = value.encode("idna").decode("ascii").lower()
        except UnicodeError:
            raise ValueError("Enter a valid domain name.") from None
        if len(ascii_domain) > 253 or any(
            not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
            for label in ascii_domain.split(".")
        ):
            raise ValueError("Enter a valid domain name without a scheme or path.")
        return ascii_domain


class DomainResponse(BaseModel):
    id: int
    title: str
    domain: str
    server_id: int | None
    server_name: str
    server_address: str
    is_active: bool
    is_consumed: bool
    binding_status: str
    observed_ips: list[str]
    binding_error: str
    binding_checked_at: datetime | None
    project_name: str
    project_port: int | None
    nginx_status: str
    nginx_url: str
    nginx_error: str
    created_at: datetime


class DomainPageResponse(BaseModel):
    items: list[DomainResponse]
    total: int
    page: int
    page_size: int
