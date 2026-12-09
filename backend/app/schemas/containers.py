"""Response models for the containers workspace."""

from datetime import datetime

from pydantic import BaseModel


class ContainerServerResponse(BaseModel):
    id: int
    name: str
    address: str
    is_active: bool
    sync_status: str
    sync_checked_at: datetime | None
    sync_last_success_at: datetime | None
    sync_error: str
    can_view_logs: bool
    can_open_terminal: bool


class ContainerInfoResponse(BaseModel):
    id: int
    server_id: int
    server_name: str
    server_address: str
    container_id: str
    name: str
    image: str
    command: str
    created: str
    running_for: str
    ports: str
    state: str
    status: str
    size: str
    labels: str
    mounts: str
    networks: str
    local_volumes: str
    docker_ps_info: dict[str, str]
    first_seen_at: datetime
    last_seen_at: datetime


class ContainerListResponse(BaseModel):
    containers: list[ContainerInfoResponse]
    servers: list[ContainerServerResponse]
    total: int
    page: int
    page_size: int
    total_pages: int


class ContainerRefreshResponse(BaseModel):
    server_id: int
    sync_status: str
    sync_checked_at: datetime | None
    sync_last_success_at: datetime | None
    sync_error: str
    container_count: int
