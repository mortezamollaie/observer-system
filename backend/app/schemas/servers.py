"""Request and response models for server registration, setup, connection and listing."""

from datetime import datetime

from pydantic import BaseModel, Field


class ServerCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    address: str = Field(min_length=1, max_length=500)
    description: str = Field(default="", max_length=2000)
    environment: str = Field(default="", max_length=80)
    owner: str = Field(default="", max_length=120)
    tags: list[str] = Field(default_factory=list, max_length=20)
    group_id: int | None = None
    ssh_username: str = Field(default="root", min_length=1, max_length=120)
    ssh_port: int = Field(default=22, ge=1, le=65535)
    ssh_private_key: str | None = Field(default=None, min_length=32, max_length=16000)
    ssh_check_interval_minutes: int = Field(default=1, ge=1, le=10080)
    is_active: bool = True


class ServerUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    address: str | None = Field(default=None, min_length=1, max_length=500)
    description: str | None = Field(default=None, max_length=2000)
    environment: str | None = Field(default=None, max_length=80)
    owner: str | None = Field(default=None, max_length=120)
    tags: list[str] | None = Field(default=None, max_length=20)
    group_id: int | None = None
    is_active: bool | None = None
    is_archived: bool | None = None


class ServerConnectionUpdate(BaseModel):
    ssh_username: str = Field(min_length=1, max_length=120)
    ssh_port: int = Field(ge=1, le=65535)
    ssh_private_key: str = Field(min_length=32, max_length=16000)
    ssh_check_interval_minutes: int = Field(ge=1, le=10080)


class ServerConnectionTest(BaseModel):
    server_id: int | None = Field(default=None, ge=1)
    address: str | None = Field(default=None, min_length=1, max_length=500)
    group_id: int | None = Field(default=None, ge=1)
    ssh_username: str | None = Field(default=None, min_length=1, max_length=120)
    ssh_port: int | None = Field(default=None, ge=1, le=65535)
    ssh_private_key: str | None = Field(default=None, min_length=32, max_length=16000)


class ManagedServerCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    address: str = Field(min_length=1, max_length=45)
    ssh_username: str = Field(min_length=1, max_length=120)
    ssh_port: int = Field(default=22, ge=1, le=65535)
    ssh_check_interval_minutes: int = Field(default=1, ge=1, le=10080)


class ServerHostKeyTrust(BaseModel):
    fingerprint: str = Field(pattern=r"^(?:[A-Za-z0-9-]+:[a-f0-9]{32}|SHA256:[A-Za-z0-9+/]{43})$", max_length=80)


class ServerResponse(BaseModel):
    id: int
    name: str
    address: str
    description: str
    environment: str
    owner: str
    tags: list[str]
    ssh_username: str
    ssh_port: int
    ssh_key_configured: bool
    ssh_check_interval_minutes: int
    last_ssh_checked_at: datetime | None
    last_ssh_status: str
    last_ssh_error: str
    last_ssh_latency_ms: int | None
    docker_access_status: str
    ssh_sudo_available: bool | None
    docker_access_checked_at: datetime | None
    is_active: bool
    is_archived: bool
    is_stale: bool
    group_id: int | None
    group_name: str
    created_at: datetime


class ServerPageResponse(BaseModel):
    items: list[ServerResponse]
    total: int
    page: int
    page_size: int


class ServerCheckResponse(BaseModel):
    id: int
    status: str
    error_message: str
    latency_ms: int | None
    checked_at: datetime
    host_key_fingerprint: str | None = None
    host_key_trusted: bool = False


class ServerDockerAccessResponse(BaseModel):
    id: int
    docker_access_status: str
    sudo_available: bool | None
    checked_at: datetime | None


class ManagedServerCreateResponse(BaseModel):
    server: ServerResponse
    public_key: str
    connection_check: ServerCheckResponse


class SSHPublicKeyResponse(BaseModel):
    public_key: str
