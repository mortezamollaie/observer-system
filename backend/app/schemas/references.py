"""Request models for reference projects and their sources."""

import ipaddress
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, Field, field_validator, model_validator


class ProjectInput(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=20000)
    logo_base64: str | None = Field(default=None, max_length=2800000)

    @field_validator("name")
    @classmethod
    def valid_name(cls, value):
        value = value.strip()
        if not value or any(ord(c) < 32 for c in value):
            raise ValueError("Enter a project name without control characters")
        return value


class ProjectSourceInput(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    domain: str | None = Field(default=None, max_length=253)
    location_type: Literal["server", "external", "other"] = "server"
    server_id: int | None = Field(default=None, ge=1)
    external_title: str | None = Field(default=None, max_length=160)
    external_ip: str | None = Field(default=None, max_length=45)
    location_text: str | None = Field(default=None, max_length=200)
    repository_url: str | None = Field(default=None, max_length=500)
    port: int | None = Field(default=None, ge=1, le=65535)

    @field_validator("name")
    @classmethod
    def valid_source_name(cls, value):
        value = value.strip()
        if not value or any(ord(char) < 32 for char in value):
            raise ValueError("Enter a source name without control characters")
        return value

    @field_validator("domain")
    @classmethod
    def clean_domain(cls, value):
        if value is None:
            return None
        value = value.strip()
        if not value:
            return None
        if any(ord(char) < 33 or char.isspace() for char in value):
            raise ValueError("Enter a valid domain or leave it empty")
        return value

    @field_validator("external_title", "location_text")
    @classmethod
    def clean_location_text(cls, value):
        if value is None:
            return None
        value = value.strip()
        return value or None

    @field_validator("external_ip")
    @classmethod
    def valid_external_ip(cls, value):
        if value is None or not value.strip():
            return None
        try:
            return str(ipaddress.ip_address(value.strip()))
        except ValueError:
            raise ValueError("Enter a valid IPv4 or IPv6 address") from None

    @field_validator("repository_url")
    @classmethod
    def valid_repository_url(cls, value):
        if value is None or not value.strip():
            return None
        value = value.strip()
        try:
            parsed = urlsplit(value)
            hostname = parsed.hostname.lower() if parsed.hostname else ""
            port = parsed.port
        except ValueError:
            raise ValueError("Enter a valid GitHub repository URL") from None
        path_parts = [part for part in parsed.path.split("/") if part]
        if parsed.scheme != "https" or hostname not in {"github.com", "www.github.com"} or port not in {None, 443} or parsed.username or parsed.password or len(path_parts) < 2:
            raise ValueError("Enter an HTTPS GitHub repository URL, such as https://github.com/owner/repository")
        return value.rstrip("/")

    @model_validator(mode="after")
    def require_location_fields(self):
        if self.location_type == "server":
            if self.server_id is None:
                raise ValueError("Choose a server")
            self.external_title = self.external_ip = self.location_text = None
        elif self.location_type == "external":
            if not self.external_title or not self.external_ip:
                raise ValueError("Enter a title and IP address for the external server")
            self.server_id = self.location_text = None
        elif not self.location_text:
            raise ValueError("Enter the other hosting location")
        else:
            self.server_id = self.external_title = self.external_ip = None
        return self
