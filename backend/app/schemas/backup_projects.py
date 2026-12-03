"""Request and response models for projects whose backups are tracked in storage buckets."""

from datetime import datetime

from pydantic import BaseModel, Field


class ProjectCreate(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    address: str = Field(min_length=1, max_length=500)
    description: str = Field(default="", max_length=2000)
    max_backup_age_hours: int = Field(default=24, ge=1, le=8760)
    retention_days: int | None = Field(default=None, ge=1, le=3650)


class ProjectSettingsUpdate(BaseModel):
    max_backup_age_hours: int = Field(ge=1, le=8760)
    retention_days: int | None = Field(default=None, ge=1, le=3650)


class BackupProjectResponse(BaseModel):
    id: int
    title: str
    address: str
    description: str
    storage_bucket_id: int | None
    max_backup_age_hours: int
    retention_days: int | None
    created_at: datetime
