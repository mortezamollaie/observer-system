"""Request and response models for uptime monitors."""

from datetime import datetime

from pydantic import BaseModel, Field


class UptimeMonitorCreate(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    url: str = Field(min_length=1, max_length=2048)


class UptimeCheckResponse(BaseModel):
    id: int
    status: str
    status_code: int | None
    latency_ms: float | None
    error_message: str
    checked_at: datetime


class UptimeMonitorResponse(BaseModel):
    id: int
    title: str
    url: str
    created_at: datetime
    checks: list[UptimeCheckResponse]
