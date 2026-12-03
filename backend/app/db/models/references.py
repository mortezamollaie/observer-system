"""Reference projects and the places their sources live."""

from datetime import datetime, timezone

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.db.models.servers import MonitoredServer


class ReferenceProject(Base):
    """Reference information independent of deployable projects and command folders."""
    __tablename__ = "reference_projects"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(Text, default="")
    logo_filename: Mapped[str | None] = mapped_column(String(64), nullable=True)
    sources: Mapped[list["ProjectSource"]] = relationship(
        back_populates="project", cascade="all, delete-orphan", passive_deletes=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))


class ProjectSource(Base):
    """A source deployment associated with a reference project."""
    __tablename__ = "reference_project_sources"
    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("reference_projects.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    domain: Mapped[str | None] = mapped_column(String(253), nullable=True)
    location_type: Mapped[str] = mapped_column(String(20), nullable=False, default="server", server_default="server")
    server_id: Mapped[int | None] = mapped_column(ForeignKey("monitored_servers.id", ondelete="SET NULL"), nullable=True, index=True)
    external_title: Mapped[str | None] = mapped_column(String(160), nullable=True)
    external_ip: Mapped[str | None] = mapped_column(String(45), nullable=True)
    location_text: Mapped[str | None] = mapped_column(String(200), nullable=True)
    repository_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    port: Mapped[int | None] = mapped_column(Integer, nullable=True)
    project: Mapped[ReferenceProject] = relationship(back_populates="sources")
    server: Mapped[MonitoredServer | None] = relationship()
