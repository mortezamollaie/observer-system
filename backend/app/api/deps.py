"""Shared FastAPI dependencies: database sessions, authentication and permission guards."""

from typing import Generator

import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import COOKIE_NAME, JWT_ALGORITHM
from app.db.models.users import User
from app.db.session import SessionLocal
from app.services.access.features import FEATURE_KEYS, has_feature_access

bearer_scheme = HTTPBearer(auto_error=False)


def require_feature_resource(user: User, feature: str, resource_id: str | int) -> None:
    if not has_feature_access(user, feature, resource_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Requested item not found")


def require_feature_access(feature: str):
    if feature not in FEATURE_KEYS:
        raise ValueError(f"Unknown feature permission: {feature}")

    def dependency(user: User = Depends(get_authenticated_user)) -> User:
        if not has_feature_access(user, feature):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access to {feature} has not been assigned",
            )
        return user

    return dependency


def get_db() -> Generator[Session, None, None]:
    database = SessionLocal()
    try:
        yield database
    finally:
        database.close()


def unauthorized() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid email or password",
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_authenticated_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    database: Session = Depends(get_db),
) -> User:
    token = credentials.credentials if credentials else request.cookies.get(COOKIE_NAME)
    if not token:
        raise unauthorized()
    try:
        claims = jwt.decode(
            token,
            get_settings().secret_key,
            algorithms=[JWT_ALGORITHM],
        )
        subject = claims.get("sub")
        token_version = claims.get("ver")
    except jwt.PyJWTError:
        raise unauthorized() from None
    if not subject or not str(subject).isdigit():
        raise unauthorized()
    user = database.get(User, int(subject))
    if not user or not user.is_active or token_version != user.token_version:
        raise unauthorized()
    return user


def get_current_user(user: User = Depends(get_authenticated_user)) -> User:
    """Keep general workspace APIs administrator-only; feature APIs use explicit grants."""
    if not user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="No workspace access has been assigned")
    return user


def require_admin(user: User = Depends(get_authenticated_user)) -> User:
    if not user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Administrator access required")
    return user
