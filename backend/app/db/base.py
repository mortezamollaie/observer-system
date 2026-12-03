"""Declarative base class shared by every SQLAlchemy model."""

from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    """Base for future SQLAlchemy models."""
