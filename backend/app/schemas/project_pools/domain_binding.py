"""Models for binding a project's published port to a domain."""

from datetime import datetime

from pydantic import BaseModel, Field


class ProjectDomainOption(BaseModel):
    id: int
    title: str
    domain: str
    server_name: str
    server_address: str


class ProjectDomainBindingSummary(BaseModel):
    domain_id: int
    domain_title: str
    domain: str
    port: int | None
    status: str
    url: str
    error: str
    log: str
    updated_at: datetime | None


class ProjectDomainStepResponse(BaseModel):
    project_name: str
    folder_path: str
    server_name: str
    server_address: str
    ports: list[dict[str, str | int | bool]]
    ports_checked_at: datetime | None
    port_scan_warning: str
    domains: list[ProjectDomainOption]
    binding: ProjectDomainBindingSummary | None


class ProjectDomainBindPayload(BaseModel):
    domain_id: int = Field(ge=1)
    port: int = Field(ge=1, le=65535)


class ProjectDomainBindResponse(BaseModel):
    domain_id: int
    domain_title: str
    domain: str
    port: int
    status: str
    url: str
    error: str
    log: str
    updated_at: datetime | None
