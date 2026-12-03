"""GitHub App installations, repositories and pull requests."""

from datetime import datetime, timezone

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base


class GitHubInstallAttempt(Base):
    """Short-lived, one-use state used to protect GitHub installation redirects."""

    __tablename__ = "github_install_attempts"

    state_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    completed_installation_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )


class GitHubInstallation(Base):
    """A verified installation of Observer's GitHub App."""

    __tablename__ = "github_installations"

    id: Mapped[int] = mapped_column(primary_key=True)
    installation_id: Mapped[int] = mapped_column(BigInteger, unique=True, index=True, nullable=False)
    account_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    account_login: Mapped[str] = mapped_column(String(255), nullable=False)
    account_type: Mapped[str] = mapped_column(String(40), default="", nullable=False)
    repository_selection: Mapped[str] = mapped_column(String(24), default="selected", nullable=False)
    suspended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc), nullable=False,
    )
    repositories: Mapped[list["GitHubRepository"]] = relationship(
        back_populates="installation", cascade="all, delete-orphan", passive_deletes=True
    )


class GitHubRepository(Base):
    """Repository metadata available to a verified GitHub App installation."""

    __tablename__ = "github_repositories"
    __table_args__ = (
        UniqueConstraint(
            "installation_record_id", "repository_id", name="uq_github_installation_repository"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    installation_record_id: Mapped[int] = mapped_column(
        ForeignKey("github_installations.id", ondelete="CASCADE"), index=True, nullable=False
    )
    repository_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    full_name: Mapped[str] = mapped_column(String(512), nullable=False, index=True)
    owner_login: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    private: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    html_url: Mapped[str] = mapped_column(String(1000), default="", nullable=False)
    default_branch: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    pushed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc), nullable=False,
    )
    installation: Mapped[GitHubInstallation] = relationship(back_populates="repositories")


class GitHubRepositoryExclusion(Base):
    """A repository hidden from Observer while GitHub App access remains installed."""

    __tablename__ = "github_repository_exclusions"
    __table_args__ = (
        UniqueConstraint(
            "installation_record_id", "repository_id", name="uq_github_repository_exclusion"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    installation_record_id: Mapped[int] = mapped_column(
        ForeignKey("github_installations.id", ondelete="CASCADE"), index=True, nullable=False
    )
    repository_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )


class GitHubPullRequest(Base):
    """The latest GitHub pull-request state received for a connected repository."""

    __tablename__ = "github_pull_requests"
    __table_args__ = (
        UniqueConstraint("repository_record_id", "number", name="uq_github_repository_pull_request"),
        Index("ix_github_pull_requests_last_event", "last_event_at"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    repository_record_id: Mapped[int] = mapped_column(
        ForeignKey("github_repositories.id", ondelete="CASCADE"), index=True, nullable=False
    )
    number: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    state: Mapped[str] = mapped_column(String(20), default="open", nullable=False, index=True)
    draft: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    author_login: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    head_sha: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    head_ref: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    base_ref: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    html_url: Mapped[str] = mapped_column(String(1000), default="", nullable=False)
    last_action: Mapped[str] = mapped_column(String(40), default="", nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )
    last_event_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )
