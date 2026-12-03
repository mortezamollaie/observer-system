"""Request models for ArvanCloud DNS accounts and records."""

from typing import Any

from pydantic import BaseModel, Field


class ArvanDnsAccountCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    api_key: str = Field(min_length=1, max_length=512)
    is_active: bool = True


class AccountStatusUpdate(BaseModel):
    is_active: bool


class DnsRecordPayload(BaseModel):
    type: str = Field(min_length=1, max_length=20)
    name: str = Field(min_length=1, max_length=255)
    value: Any
    ttl: int = Field(default=120, ge=0, le=2147483647)
    cloud: bool = False
    upstream_https: str | None = None
    ip_filter_mode: Any | None = None
