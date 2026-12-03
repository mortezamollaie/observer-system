"""User management: listing, creation, profile, status, password and feature permissions."""

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.core.security import hash_password
from app.db.models.commands import ServerCommandProject
from app.db.models.deployments import AutoDeploymentProject
from app.db.models.servers import MonitoredServer, ServerContainer
from app.db.models.users import User
from app.schemas.users import (
    ManagedUserResponse,
    ManagedUsersPageResponse,
    PermissionOption,
    UserCreate,
    UserFeaturePermissionsUpdate,
    UserPasswordUpdate,
    UserUpdate,
)
from app.services.access.features import container_permission_key, feature_permissions_for

router = APIRouter(prefix="/api/v1/users", tags=["users"])


def serialize_user(user: User) -> ManagedUserResponse:
    return ManagedUserResponse(
        id=user.id,
        full_name=user.full_name,
        email=user.email,
        is_admin=user.is_admin,
        is_active=user.is_active,
        created_at=user.created_at,
        feature_permissions=feature_permissions_for(user),
    )


@router.get("", response_model=list[ManagedUserResponse])
def list_users(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> list[ManagedUserResponse]:
    users = database.scalars(select(User).order_by(User.created_at.desc())).all()
    return [serialize_user(user) for user in users]


@router.get("/permissions/options")
def list_permission_options(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, list[PermissionOption]]:
    command_rows = database.execute(
        select(ServerCommandProject, MonitoredServer.name)
        .outerjoin(MonitoredServer, MonitoredServer.id == ServerCommandProject.server_id)
        .where(ServerCommandProject.is_archived.is_(False))
        .order_by(ServerCommandProject.name, ServerCommandProject.id)
    ).all()
    commands = [PermissionOption(
        id=str(project.id),
        label=project.name,
        detail="Multiple servers" if project.project_type == "MSC" else (server_name or "Unknown server"),
    ) for project, server_name in command_rows]

    deployments = [PermissionOption(id=str(project.id), label=project.name, detail=f"{project.provider} · {project.branch}")
        for project in database.scalars(
            select(AutoDeploymentProject)
            .where(AutoDeploymentProject.is_archived.is_(False))
            .order_by(AutoDeploymentProject.name, AutoDeploymentProject.id)
        ).all()]

    container_rows = database.execute(
        select(ServerContainer, MonitoredServer.name)
        .join(MonitoredServer, MonitoredServer.id == ServerContainer.server_id)
        .where(MonitoredServer.is_archived.is_(False), MonitoredServer.is_setup_pending.is_(False))
        .order_by(MonitoredServer.name, ServerContainer.name, ServerContainer.container_id)
    ).all()
    containers = [PermissionOption(
        id=container_permission_key(container.server_id, container.container_id),
        label=container.name or container.container_id[:12],
        detail=f"{server_name} · {container.image or container.container_id[:12]}",
    ) for container, server_name in container_rows]
    return {"commands": commands, "deployments": deployments, "containers": containers}


@router.get("/page", response_model=ManagedUsersPageResponse)
def list_users_page(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=50),
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> ManagedUsersPageResponse:
    total = database.scalar(select(func.count(User.id))) or 0
    users = database.scalars(
        select(User)
        .order_by(User.created_at.desc(), User.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return ManagedUsersPageResponse(
        items=[serialize_user(user) for user in users],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=ManagedUserResponse, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: UserCreate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> ManagedUserResponse:
    user = User(
        full_name=payload.full_name.strip(),
        email=payload.email.strip().lower(),
        hashed_password=hash_password(payload.password),
        is_admin=payload.is_admin,
        is_active=payload.is_active,
    )
    database.add(user)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A user with this email already exists") from None
    database.refresh(user)
    return serialize_user(user)


@router.put("/{user_id}/permissions", response_model=ManagedUserResponse)
def update_user_permissions(
    user_id: int,
    payload: UserFeaturePermissionsUpdate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> ManagedUserResponse:
    user = database.get(User, user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    if user.is_admin:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Administrators always have access to every section")
    user.feature_permissions = payload.model_dump()
    database.commit()
    database.refresh(user)
    return serialize_user(user)


@router.patch("/{user_id}", response_model=ManagedUserResponse)
def update_user(
    user_id: int,
    payload: UserUpdate,
    current_user: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> ManagedUserResponse:
    user = database.get(User, user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    if user.id == current_user.id and payload.is_active is False:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You cannot deactivate your own account")

    if payload.full_name is not None:
        full_name = payload.full_name.strip()
        if not full_name:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Name cannot be empty")
        user.full_name = full_name

    if payload.email is not None:
        email = payload.email.strip().lower()
        if len(email) < 3:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Enter a valid email address")
        existing_user = database.scalar(
            select(User.id).where(func.lower(User.email) == email, User.id != user.id)
        )
        if existing_user is not None:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A user with this email already exists")
        user.email = email

    if payload.is_active is False and user.is_active and user.is_admin:
        # Lock the active administrators so concurrent deactivations cannot both pass.
        active_admin_ids = database.scalars(
            select(User.id).where(User.is_admin.is_(True), User.is_active.is_(True)).with_for_update()
        ).all()
        if set(active_admin_ids) <= {user.id}:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="At least one active administrator is required")

    if payload.is_active is not None and user.is_active != payload.is_active:
        user.is_active = payload.is_active
        user.token_version += 1
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A user with this email already exists") from None
    database.refresh(user)
    return serialize_user(user)


@router.put("/{user_id}/password", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
def update_user_password(
    user_id: int,
    payload: UserPasswordUpdate,
    database: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Response:
    user = database.get(User, user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    user.hashed_password = hash_password(payload.password)
    user.token_version += 1
    database.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
