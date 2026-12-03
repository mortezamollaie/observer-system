"""Request and response models for storage buckets."""

from datetime import datetime

from pydantic import BaseModel, Field, field_validator

from app.services.backups.s3 import validate_s3_endpoint


class BucketCreate(BaseModel):
    s3_account_id: int
    project_id: int | None = None
    name: str = Field(min_length=3, max_length=255)
    endpoint_url: str = Field(min_length=8, max_length=500)
    region: str = Field(default="", max_length=100)
    use_path_style: bool = False
    prefix: str = Field(default="", max_length=1024)

    @field_validator("endpoint_url")
    @classmethod
    def endpoint_must_be_secure(cls, value: str) -> str:
        return validate_s3_endpoint(value)


class BucketProjectUpdate(BaseModel):
    project_id: int


class BucketConnectionUpdate(BaseModel):
    name: str = Field(min_length=3, max_length=255)
    endpoint_url: str = Field(min_length=8, max_length=500)
    region: str = Field(default="", max_length=100)
    use_path_style: bool = False

    @field_validator("endpoint_url")
    @classmethod
    def endpoint_must_be_secure(cls, value: str) -> str:
        return validate_s3_endpoint(value)


class BucketResponse(BaseModel):
    id: int
    s3_account_id: int
    s3_account_name: str
    project_id: int | None
    project_title: str
    name: str
    endpoint_url: str
    region: str
    use_path_style: bool
    prefix: str
    last_sync_at: datetime | None
    last_sync_status: str | None
    created_at: datetime


class BucketConnectionTestResponse(BaseModel):
    reachable: bool
    bucket_name: str
    can_list_objects: bool
