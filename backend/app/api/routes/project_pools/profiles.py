"""Environment profiles: build settings, allowed users and audit history."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.core.crypto import encrypt_credential
from app.db.models.project_pools import ProjectPoolAuditEvent, ProjectPoolProfile, ProjectPoolProject
from app.db.models.users import User
from app.schemas.project_pools.environments import ProfilePayload, ProfileResponse

router = APIRouter(prefix="/api/v1/project-pools", tags=["project-pools"])


def serialize_profile(profile: ProjectPoolProfile) -> ProfileResponse:
    return ProfileResponse(
        project_id=profile.project_id, dockerfile_path=profile.dockerfile_path,
        build_context=profile.build_context, app_port=profile.app_port,
        start_command=profile.start_command,
        healthcheck_path=profile.healthcheck_path, seed_command=profile.seed_command,
        uses_database=profile.uses_database, database_image=profile.database_image,
        database_name=profile.database_name, database_user=profile.database_user,
        database_password_configured=bool(profile.database_password_encrypted),
        default_ttl_minutes=profile.default_ttl_minutes,
        max_ttl_minutes=profile.max_ttl_minutes, cpu_limit=profile.cpu_limit,
        memory_limit_mb=profile.memory_limit_mb, git_token_configured=bool(profile.git_token_encrypted),
        allowed_user_ids=profile.allowed_user_ids or [],
    )


@router.get("/profiles/{project_id}", response_model=ProfileResponse)
def get_profile(project_id: int, _: User = Depends(require_admin), database: Session = Depends(get_db)):
    if database.get(ProjectPoolProject, project_id) is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    profile = database.scalar(select(ProjectPoolProfile).where(ProjectPoolProfile.project_id == project_id))
    if profile is None:
        profile = ProjectPoolProfile(project_id=project_id)
        database.add(profile)
        database.commit()
        database.refresh(profile)
    return serialize_profile(profile)


@router.get("/profiles/{project_id}/users")
def profile_user_options(project_id: int, _: User = Depends(require_admin), database: Session = Depends(get_db)):
    if database.get(ProjectPoolProject, project_id) is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    return [{"id": user.id, "name": user.full_name or user.email, "email": user.email}
            for user in database.scalars(select(User).where(User.is_active.is_(True)).order_by(User.email)).all()]


@router.get("/profiles/{project_id}/audit")
def profile_audit(project_id: int, _: User = Depends(require_admin), database: Session = Depends(get_db)):
    if database.get(ProjectPoolProject, project_id) is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    rows = database.scalars(
        select(ProjectPoolAuditEvent).where(ProjectPoolAuditEvent.project_id == project_id)
        .order_by(ProjectPoolAuditEvent.created_at.desc(), ProjectPoolAuditEvent.id.desc()).limit(50)
    ).all()
    return [{"action": row.action, "snapshot": row.snapshot, "created_at": row.created_at} for row in rows]


@router.put("/profiles/{project_id}", response_model=ProfileResponse)
def save_profile(
    project_id: int, payload: ProfilePayload, user: User = Depends(require_admin),
    database: Session = Depends(get_db),
):
    if database.get(ProjectPoolProject, project_id) is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    profile = database.scalar(select(ProjectPoolProfile).where(ProjectPoolProfile.project_id == project_id))
    if profile is None:
        profile = ProjectPoolProfile(project_id=project_id)
        database.add(profile)
    allowed_ids = set(payload.allowed_user_ids)
    active_ids = set(database.scalars(
        select(User.id).where(User.is_active.is_(True), User.id.in_(allowed_ids))
    ).all()) if allowed_ids else set()
    if active_ids != allowed_ids:
        raise HTTPException(status_code=422, detail="Choose only active Observer users.")
    values = payload.model_dump(exclude={"git_token", "clear_git_token", "database_password", "clear_database_password"})
    for key, value in values.items():
        setattr(profile, key, value)
    if payload.clear_git_token:
        profile.git_token_encrypted = ""
    elif payload.git_token:
        profile.git_token_encrypted = encrypt_credential(payload.git_token)
    if payload.clear_database_password:
        profile.database_password_encrypted = ""
    elif payload.database_password:
        profile.database_password_encrypted = encrypt_credential(payload.database_password)
    database.flush()
    database.add(ProjectPoolAuditEvent(
        project_id=project_id, actor_user_id=user.id, action="profile_saved",
        snapshot={
            "dockerfile_path": profile.dockerfile_path, "build_context": profile.build_context,
            "app_port": profile.app_port, "has_start_command_override": bool(profile.start_command),
            "has_seed_command": bool(profile.seed_command), "git_token_configured": bool(profile.git_token_encrypted),
            "memory_limit_mb": profile.memory_limit_mb, "cpu_limit": profile.cpu_limit,
            "max_ttl_minutes": profile.max_ttl_minutes, "uses_database": profile.uses_database,
            "database_password_configured": bool(profile.database_password_encrypted),
        },
    ))
    database.commit()
    database.refresh(profile)
    return serialize_profile(profile)
