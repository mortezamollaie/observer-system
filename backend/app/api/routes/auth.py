"""Sign-in, sign-out and current-user endpoints."""

import secrets

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import bearer_scheme, get_authenticated_user, get_db, unauthorized
from app.core.config import get_settings
from app.core.security import COOKIE_NAME, JWT_ALGORITHM, create_access_token, hash_password, verify_password
from app.db.models.servers import ServerGroupMembership
from app.db.models.users import User
from app.db.session import SessionLocal
from app.schemas.auth import LoginRequest, LoginResponse, UserResponse
from app.services.access.features import feature_permissions_for
from app.services.auth.login_throttle import clear_failed_attempts, is_locked_out, register_failed_attempt

router = APIRouter(prefix="/api/v1/auth", tags=["authentication"])


DUMMY_PASSWORD_HASH = hash_password(secrets.token_urlsafe(32))


@router.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest, request: Request, response: Response, database: Session = Depends(get_db)) -> LoginResponse:
    email = payload.email.strip().lower()
    client_host = request.client.host if request.client else "unknown"
    attempt_key = f"{client_host}:{email}"
    if is_locked_out(attempt_key):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed login attempts. Please try again later.",
        )
    user = database.scalar(select(User).where(User.email == email))
    if user:
        password_matches = verify_password(payload.password, user.hashed_password)
    else:
        verify_password(payload.password, DUMMY_PASSWORD_HASH)
        password_matches = False
    if not user or not user.is_active or not password_matches:
        register_failed_attempt(attempt_key)
        raise unauthorized()
    clear_failed_attempts(attempt_key)

    settings = get_settings()
    token = create_access_token(str(user.id), user.token_version)
    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        httponly=True,
        secure=settings.app_env != "development",
        samesite="lax",
        max_age=settings.access_token_expire_minutes * 60,
        path="/",
    )
    return LoginResponse(
        user=UserResponse(
            id=user.id,
            full_name=user.full_name,
            email=user.email,
            is_admin=user.is_admin,
            is_active=user.is_active,
            server_group_roles=serialize_server_group_roles(user.id) if user.is_admin else [],
            feature_permissions=feature_permissions_for(user),
        ),
    )


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    database: Session = Depends(get_db),
) -> dict[str, bool]:
    settings = get_settings()
    token = credentials.credentials if credentials else request.cookies.get(COOKIE_NAME)
    if token:
        try:
            claims = jwt.decode(token, settings.secret_key, algorithms=[JWT_ALGORITHM])
            subject = claims.get("sub")
            version = claims.get("ver")
            if subject and str(subject).isdigit() and isinstance(version, int):
                user = database.get(User, int(subject))
                if user and user.token_version == version:
                    user.token_version += 1
                    database.commit()
        except jwt.PyJWTError:
            pass
    response.delete_cookie(
        COOKIE_NAME,
        path="/",
        httponly=True,
        secure=settings.app_env != "development",
        samesite="lax",
    )
    return {"ok": True}


@router.get("/me", response_model=UserResponse)
def current_user(user: User = Depends(get_authenticated_user)) -> UserResponse:
    return UserResponse(
        id=user.id,
        full_name=user.full_name,
        email=user.email,
        is_admin=user.is_admin,
        is_active=user.is_active,
        server_group_roles=serialize_server_group_roles(user.id) if user.is_admin else [],
        feature_permissions=feature_permissions_for(user),
    )


def serialize_server_group_roles(user_id: int) -> list[dict]:
    from sqlalchemy import select

    from app.db.models.servers import ServerGroup

    with SessionLocal() as database:
        rows = database.execute(
            select(ServerGroupMembership.group_id, ServerGroupMembership.role, ServerGroup.name)
            .join(ServerGroup, ServerGroup.id == ServerGroupMembership.group_id)
            .where(ServerGroupMembership.user_id == user_id)
        ).all()
        return [{"group_id": group_id, "role": role, "group_name": name} for group_id, role, name in rows]
