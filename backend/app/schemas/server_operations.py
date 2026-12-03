"""Request models for alert settings, maintenance, probes, approved operations and installers."""

import ipaddress
import re
from datetime import datetime

from pydantic import BaseModel, Field, field_validator

from app.core.webhook import validate_webhook_url
from app.services.servers.probes import safe_probe_path, valid_probe_name

# systemd unit names accepted for log reads and approved operations.
SERVICE_UNIT_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.@:-]{0,159}$")


class DnsChangePayload(BaseModel):
    nameservers: list[str] = Field(min_length=1, max_length=8)

    @field_validator("nameservers")
    @classmethod
    def validate_nameservers(cls, values: list[str]) -> list[str]:
        normalized = []
        for value in values:
            if not isinstance(value, str) or len(value) > 64:
                raise ValueError("DNS addresses must be short IPv4 or IPv6 literals")
            try:
                address = ipaddress.ip_address(value.strip())
            except (ValueError, AttributeError):
                raise ValueError("Enter valid IPv4 or IPv6 DNS addresses") from None
            if address.is_unspecified or address.is_multicast or getattr(address, "scope_id", None):
                raise ValueError("DNS addresses must be usable unicast IP addresses")
            text = str(address)
            if text not in normalized:
                normalized.append(text)
        if not normalized:
            raise ValueError("Enter at least one DNS address")
        return normalized


class InstallerTaskPayload(BaseModel):
    nameservers: list[str] | None = None
    advertise_addr: str | None = Field(default=None, max_length=64)

    @field_validator("advertise_addr")
    @classmethod
    def validate_advertise_addr(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        try:
            address = ipaddress.ip_address(value.strip())
        except ValueError:
            raise ValueError("Swarm advertise address must be an IPv4 or IPv6 address") from None
        if address.is_unspecified or address.is_multicast or getattr(address, "scope_id", None):
            raise ValueError("Swarm advertise address must be a usable unicast IP address")
        return str(address)


class AlertSettingsPayload(BaseModel):
    failure_threshold: int = Field(default=3, ge=1, le=20)
    notify_recovery: bool = True
    channel_name: str = Field(default="Operations", min_length=1, max_length=120)
    webhook_url: str | None = Field(default=None, max_length=2048)
    clear_webhook: bool = False
    quiet_start: str = Field(default="", pattern=r"^$|^(?:[01]\d|2[0-3]):[0-5]\d$")
    quiet_end: str = Field(default="", pattern=r"^$|^(?:[01]\d|2[0-3]):[0-5]\d$")
    timezone: str = Field(default="UTC", max_length=80)
    cpu_threshold: float | None = Field(default=None, ge=0, le=100)
    memory_threshold: float | None = Field(default=None, ge=0, le=100)
    disk_threshold: float | None = Field(default=None, ge=0, le=100)
    network_rx_threshold_bytes: float | None = Field(default=None, ge=0)
    network_tx_threshold_bytes: float | None = Field(default=None, ge=0)
    consecutive_metric_samples: int = Field(default=2, ge=1, le=10)

    @field_validator("timezone")
    @classmethod
    def check_timezone(cls, value: str) -> str:
        from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError:
            raise ValueError("Use a valid IANA timezone") from None
        return value

    @field_validator("webhook_url")
    @classmethod
    def check_webhook(cls, value: str | None) -> str | None:
        if not value:
            return value
        return validate_webhook_url(value)


class MaintenancePayload(BaseModel):
    starts_at: datetime
    ends_at: datetime
    description: str = Field(default="", max_length=500)


class ProbePayload(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    kind: str = Field(default="tcp", pattern="^(tcp|http|https)$")
    port: int = Field(default=80, ge=1, le=65535)
    path: str = Field(default="/", max_length=500)
    expected_status: int = Field(default=200, ge=100, le=599)
    interval_minutes: int = Field(default=5, ge=1, le=10080)
    is_active: bool = True

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        if not valid_probe_name(value):
            raise ValueError("Use a simple service name")
        return value.strip()

    @field_validator("path")
    @classmethod
    def validate_path(cls, value: str) -> str:
        if not safe_probe_path(value):
            raise ValueError("HTTP path must be a relative path beginning with /")
        return value


class ProbeUpdate(BaseModel):
    is_active: bool


class OperationPayload(BaseModel):
    action: str = Field(pattern="^(service_status|service_start|service_stop|service_restart)$")
    unit: str = Field(min_length=1, max_length=160)
    confirm: bool = False

    @field_validator("unit")
    @classmethod
    def validate_unit(cls, value: str) -> str:
        if not SERVICE_UNIT_PATTERN.fullmatch(value):
            raise ValueError("Service names may contain letters, digits, dots, dashes, colons, and underscores only")
        return value
