"""Request and response models for S3 accounts and bucket discovery."""

from datetime import datetime

from pydantic import BaseModel, Field


class S3AccountCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    provider: str = Field(min_length=1, max_length=50)
    access_key_id: str = Field(min_length=1, max_length=256)
    secret_access_key: str = Field(min_length=1, max_length=512)
    is_active: bool = True


class S3AccountUpdate(BaseModel):
    is_active: bool


class S3AccountResponse(BaseModel):
    id: int
    name: str
    provider: str
    is_active: bool
    has_access_key: bool
    has_secret_key: bool
    credentials_ready: bool
    created_at: datetime


class BucketDiscoveryRequest(BaseModel):
    endpoint_url: str = Field(min_length=8, max_length=500)
    region: str = Field(default="", max_length=100)
    use_path_style: bool = True


class DiscoveredBucketResponse(BaseModel):
    name: str
    created_at: datetime | None = None
    configured: bool
