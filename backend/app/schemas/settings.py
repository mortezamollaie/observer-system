"""Request models for monitoring and SMS provider settings."""

import re

from pydantic import BaseModel, Field, field_validator

from app.services.monitoring.sms_providers import normalize_iranian_mobile


class MonitoringSettingsUpdate(BaseModel):
    server_check_interval_minutes: int = Field(ge=1, le=1440)


class SmsProviderSettingsUpdate(BaseModel):
    api_key: str | None = Field(default=None, max_length=4096)
    clear_api_key: bool = False
    template_id: int | None = Field(default=None, ge=1, le=2_147_483_647)
    server_parameter_name: str = Field(default="server", min_length=1, max_length=50)
    item_parameter_name: str = Field(default="item", min_length=1, max_length=50)
    value_parameter_name: str = Field(default="value", min_length=1, max_length=50)

    @field_validator("api_key")
    @classmethod
    def normalize_api_key(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        return value or None

    @field_validator("server_parameter_name", "item_parameter_name", "value_parameter_name")
    @classmethod
    def validate_parameter_name(cls, value: str) -> str:
        value = value.strip()
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,49}", value):
            raise ValueError("Use a pattern key with English letters, numbers, or underscores")
        return value


class SmsPatternTest(BaseModel):
    mobile: str = Field(min_length=1, max_length=40)
    api_key: str | None = Field(default=None, max_length=4096)
    template_id: int = Field(ge=1, le=2_147_483_647)
    server_parameter_name: str = Field(default="server", min_length=1, max_length=50)
    item_parameter_name: str = Field(default="item", min_length=1, max_length=50)
    value_parameter_name: str = Field(default="value", min_length=1, max_length=50)

    @field_validator("mobile")
    @classmethod
    def validate_mobile(cls, value: str) -> str:
        return normalize_iranian_mobile(value)

    @field_validator("api_key")
    @classmethod
    def normalize_api_key(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        return value or None

    @field_validator("server_parameter_name", "item_parameter_name", "value_parameter_name")
    @classmethod
    def validate_parameter_name(cls, value: str) -> str:
        value = value.strip()
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,49}", value):
            raise ValueError("Use a pattern key with English letters, numbers, or underscores")
        return value
