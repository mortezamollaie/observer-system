"""Response models for backup objects and bucket syncs."""

from datetime import datetime

from pydantic import BaseModel


class BackupResponse(BaseModel):
    id: int
    project_id: int
    project_title: str
    bucket_id: int
    bucket_name: str
    object_key: str
    size_bytes: int
    last_modified: datetime
    storage_class: str
    is_deleted: bool


class SyncResponse(BaseModel):
    id: int
    status: str
    discovered_count: int
    total_count: int
    error_message: str
    started_at: datetime
    finished_at: datetime | None
