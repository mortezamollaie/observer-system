"""Request models for ParsPack DNS accounts."""

from pydantic import BaseModel, Field


class ParsPackDnsAccountCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    api_token: str = Field(min_length=1, max_length=1800)
    is_active: bool = True


class AccountStatusUpdate(BaseModel):
    is_active: bool
