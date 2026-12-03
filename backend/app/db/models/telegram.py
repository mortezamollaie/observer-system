"""Telegram bots, chats, notification routes and delivery queue."""

from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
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
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class TelegramBot(Base):
    """An Observer-managed Telegram bot; its token is encrypted at rest."""

    __tablename__ = "telegram_bots"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    token_encrypted: Mapped[str] = mapped_column(Text, nullable=False)
    telegram_user_id: Mapped[int] = mapped_column(BigInteger, unique=True, nullable=False)
    username: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    first_name: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )


class TelegramChat(Base):
    """A group or channel that one configured bot can post to."""

    __tablename__ = "telegram_chats"
    __table_args__ = (UniqueConstraint("bot_id", "chat_id", name="uq_telegram_chat_bot_chat"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    bot_id: Mapped[int] = mapped_column(ForeignKey("telegram_bots.id", ondelete="CASCADE"), index=True)
    chat_id: Mapped[str] = mapped_column(String(120), nullable=False)
    label: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    chat_type: Mapped[str] = mapped_column(String(24), nullable=False)
    title: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    is_allowed: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )


class TelegramNotificationRoute(Base):
    """Routes a saved command or deployment webhook to one approved Telegram bot."""

    __tablename__ = "telegram_notification_routes"
    __table_args__ = (
        Index("uq_telegram_route_target_bot", "target_type", "target_id", "bot_id", unique=True),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    target_type: Mapped[str] = mapped_column(String(20), nullable=False)
    target_id: Mapped[int] = mapped_column(Integer, nullable=False)
    bot_id: Mapped[int] = mapped_column(ForeignKey("telegram_bots.id", ondelete="CASCADE"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc), nullable=False,
    )


class TelegramDelivery(Base):
    """Durable Telegram API delivery record, including response and egress proxy."""

    __tablename__ = "telegram_deliveries"
    __table_args__ = (
        UniqueConstraint("event_key", name="uq_telegram_delivery_event_key"),
        Index("ix_telegram_deliveries_status_next_attempt", "status", "next_attempt_at"),
        Index("ix_telegram_deliveries_created_at", "created_at"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    event_key: Mapped[str] = mapped_column(String(180), nullable=False)
    source_type: Mapped[str] = mapped_column(String(24), nullable=False)
    source_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    source_name: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    bot_id: Mapped[int | None] = mapped_column(ForeignKey("telegram_bots.id", ondelete="SET NULL"), nullable=True)
    bot_name: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    chat_record_id: Mapped[int | None] = mapped_column(ForeignKey("telegram_chats.id", ondelete="SET NULL"), nullable=True)
    chat_id: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    chat_name: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    message_text: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="queued", server_default="queued", nullable=False, index=True)
    attempt_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    http_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    telegram_response: Mapped[dict | list | None] = mapped_column(JSON, nullable=True)
    attempt_history: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    telegram_message_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    error_message: Mapped[str] = mapped_column(String(1000), default="", nullable=False)
    proxy_node_id: Mapped[int | None] = mapped_column(ForeignKey("vpn_nodes.id", ondelete="SET NULL"), nullable=True)
    proxy_node_name: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    proxy_latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )
    last_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    next_attempt_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False, index=True
    )
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
