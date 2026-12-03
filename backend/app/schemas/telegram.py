"""Request models for Telegram bots, chats and notification routes."""

from pydantic import BaseModel, Field, field_validator


class BotCreatePayload(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    token: str = Field(min_length=20, max_length=512)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Enter a name for this bot")
        return cleaned

    @field_validator("token")
    @classmethod
    def clean_token(cls, value: str) -> str:
        cleaned = value.strip()
        if ":" not in cleaned or not cleaned.split(":", 1)[0].isdigit():
            raise ValueError("Enter a valid Telegram bot token")
        return cleaned


class ChatCreatePayload(BaseModel):
    chat_id: str = Field(min_length=1, max_length=120)
    label: str = Field(default="", max_length=160)

    @field_validator("chat_id")
    @classmethod
    def clean_chat_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Enter a Telegram chat ID or @username")
        return cleaned

    @field_validator("label")
    @classmethod
    def clean_label(cls, value: str) -> str:
        return value.strip()


class ChatApprovalPayload(BaseModel):
    is_allowed: bool


class RoutePayload(BaseModel):
    bot_ids: list[int] = Field(default_factory=list, max_length=100)
