"""Request model for per-server SMS alert thresholds."""

from pydantic import BaseModel, Field, field_validator

from app.services.monitoring.sms_providers import normalize_iranian_mobile


class ServerSmsAlertUpdate(BaseModel):
    enabled: bool = False
    cpu_threshold: float | None = Field(default=None, ge=0, le=100)
    memory_threshold: float | None = Field(default=None, ge=0, le=100)
    disk_threshold: float | None = Field(default=None, ge=0, le=100)
    mobile: str | None = Field(default=None, max_length=40)
    clear_recipient: bool = False

    @field_validator("mobile")
    @classmethod
    def normalize_mobile(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        return normalize_iranian_mobile(value)
