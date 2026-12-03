"""Development environments: options, listing, creation, deletion, retry and events."""

import secrets
import uuid
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_authenticated_user, get_db
from app.core.clock import utc_now
from app.core.crypto import encrypt_credential
from app.db.models.project_pools import (
    ProjectPoolDomain,
    ProjectPoolEnvironment,
    ProjectPoolEnvironmentEvent,
    ProjectPoolProfile,
    ProjectPoolProject,
    ProjectPoolRepository,
)
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.project_pools.environments import EnvironmentCreatePayload, validate_shell_syntax
from app.services.access.servers import can_access_server
from app.services.project_pools.domains import check_domain_binding
from app.services.project_pools.environment_remote import add_event

router = APIRouter(prefix="/api/v1/project-pools", tags=["project-pools"])


def serialize_environment(database: Session, environment: ProjectPoolEnvironment) -> dict:
    project = database.get(ProjectPoolProject, environment.project_id)
    server = database.get(MonitoredServer, environment.server_id)
    return {
        "id": environment.id, "public_id": environment.public_id,
        "project_id": environment.project_id, "project_title": project.title if project else "Unavailable",
        "server_id": environment.server_id, "server_name": server.name if server else "Unavailable",
        "domain_id": environment.domain_id, "domain": environment.domain_name,
        "branch": environment.branch, "commit_sha": environment.commit_sha,
        "status": environment.status, "health_status": environment.health_status,
        "expires_at": environment.expires_at, "ready_url": environment.ready_url,
        "last_error": environment.last_error, "created_at": environment.created_at,
        "started_at": environment.started_at, "finished_at": environment.finished_at,
    }


@router.get("/environments/options")
def environment_options(user: User = Depends(get_authenticated_user), database: Session = Depends(get_db)):
    projects = database.execute(
        select(ProjectPoolProject, ProjectPoolRepository.title)
        .join(ProjectPoolRepository, ProjectPoolRepository.id == ProjectPoolProject.repository_id)
        .order_by(ProjectPoolProject.title)
    ).all()
    servers = database.scalars(
        select(MonitoredServer).where(
            MonitoredServer.is_active.is_(True), MonitoredServer.is_archived.is_(False),
            MonitoredServer.is_setup_pending.is_(False),
        ).order_by(MonitoredServer.name)
    ).all()
    domains = database.scalars(
        select(ProjectPoolDomain).where(
            ProjectPoolDomain.is_active.is_(True), ProjectPoolDomain.is_consumed.is_(False),
        ).order_by(ProjectPoolDomain.domain)
    ).all()
    profiles = {
        profile.project_id: profile
        for profile in database.scalars(select(ProjectPoolProfile)).all()
    }
    accessible_projects = [
        (project, repo_title) for project, repo_title in projects
        if user.is_admin or (profiles.get(project.id) and user.id in (profiles[project.id].allowed_user_ids or []))
    ]
    accessible_servers = [server for server in servers if can_access_server(user, server, "operator", database)]
    accessible_server_ids = {server.id for server in accessible_servers}
    available_domains = [
        domain for domain in domains
        if domain.server_id in accessible_server_ids and domain.binding_status == "bound"
    ]
    return {
        "projects": [
            {"id": project.id, "title": project.title, "repository_title": repo_title,
             "configured": bool(profiles.get(project.id) and profiles[project.id].dockerfile_path.strip()),
             "default_ttl_minutes": profiles[project.id].default_ttl_minutes if project.id in profiles else 480,
             "max_ttl_minutes": profiles[project.id].max_ttl_minutes if project.id in profiles else 1440,
             "allowed_user_ids": profiles[project.id].allowed_user_ids if project.id in profiles else []}
            for project, repo_title in accessible_projects
        ],
        "servers": [
            {"id": server.id, "name": server.name, "address": server.address,
             "ssh_ready": bool(server.ssh_private_key_encrypted or
                               (server.server_group and server.server_group.ssh_private_key_encrypted)),
             "host_key_trusted": bool(server.ssh_host_key_fingerprint)}
            for server in accessible_servers
        ],
        "domains": [
            {"id": domain.id, "title": domain.title, "domain": domain.domain,
             "server_id": domain.server_id, "binding_status": domain.binding_status,
             "binding_checked_at": domain.binding_checked_at}
            for domain in available_domains
        ],
    }


@router.get("/environments/page")
def list_environments(
    page: int = Query(default=1, ge=1), page_size: int = Query(default=10, ge=1, le=50),
    search: str = Query(default="", max_length=200), user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
):
    query = search.strip()
    statement = select(ProjectPoolEnvironment)
    count_statement = select(func.count(ProjectPoolEnvironment.id))
    if not user.is_admin:
        statement = statement.where(ProjectPoolEnvironment.owner_user_id == user.id)
        count_statement = count_statement.where(ProjectPoolEnvironment.owner_user_id == user.id)
    if query:
        matching_ids = select(ProjectPoolProject.id).where(ProjectPoolProject.title.ilike(f"%{query}%"))
        statement = statement.where(
            ProjectPoolEnvironment.domain_name.ilike(f"%{query}%")
            | ProjectPoolEnvironment.branch.ilike(f"%{query}%")
            | ProjectPoolEnvironment.project_id.in_(matching_ids)
        )
        count_statement = count_statement.where(
            ProjectPoolEnvironment.domain_name.ilike(f"%{query}%")
            | ProjectPoolEnvironment.branch.ilike(f"%{query}%")
            | ProjectPoolEnvironment.project_id.in_(matching_ids)
        )
    total = database.scalar(count_statement) or 0
    rows = database.scalars(
        statement.order_by(ProjectPoolEnvironment.created_at.desc(), ProjectPoolEnvironment.id.desc())
        .offset((page - 1) * page_size).limit(page_size)
    ).all()
    return {"items": [serialize_environment(database, row) for row in rows], "total": total, "page": page, "page_size": page_size}


@router.get("/environments/{environment_id}/events")
def list_environment_events(
    environment_id: int, user: User = Depends(get_authenticated_user), database: Session = Depends(get_db),
):
    environment = database.get(ProjectPoolEnvironment, environment_id)
    if environment is None or (not user.is_admin and environment.owner_user_id != user.id):
        raise HTTPException(status_code=404, detail="Environment not found.")
    rows = database.scalars(
        select(ProjectPoolEnvironmentEvent).where(ProjectPoolEnvironmentEvent.environment_id == environment_id)
        .order_by(ProjectPoolEnvironmentEvent.created_at, ProjectPoolEnvironmentEvent.id)
    ).all()
    return [{"id": row.id, "event_type": row.event_type, "status": row.status,
             "message": row.message, "created_at": row.created_at} for row in rows]


@router.post("/environments", status_code=status.HTTP_202_ACCEPTED)
def create_environment(
    payload: EnvironmentCreatePayload, user: User = Depends(get_authenticated_user),
    database: Session = Depends(get_db),
):
    existing = database.scalar(select(ProjectPoolEnvironment).where(
        ProjectPoolEnvironment.idempotency_key == payload.idempotency_key
    ))
    if existing:
        if existing.owner_user_id != user.id:
            raise HTTPException(status_code=409, detail="This request key has already been used.")
        return serialize_environment(database, existing)

    active_count = database.scalar(select(func.count(ProjectPoolEnvironment.id)).where(
        ProjectPoolEnvironment.owner_user_id == user.id,
        ProjectPoolEnvironment.status.in_(["queued", "preparing", "building", "starting", "seeding", "ready", "cleanup_queued", "deleting", "cleanup_failed"]),
    )) or 0
    if active_count >= 2:
        raise HTTPException(status_code=409, detail="You already have two active or preparing environments. Stop one before creating another.")

    project = database.get(ProjectPoolProject, payload.project_id)
    server = database.get(MonitoredServer, payload.server_id)
    profile = database.scalar(select(ProjectPoolProfile).where(ProjectPoolProfile.project_id == payload.project_id))
    domain = database.get(ProjectPoolDomain, payload.domain_id)
    if not project or not profile:
        raise HTTPException(status_code=409, detail="Configure a project profile before creating an environment.")
    if not user.is_admin and user.id not in (profile.allowed_user_ids or []):
        raise HTTPException(status_code=404, detail="Project not found.")
    if not profile.dockerfile_path.strip():
        raise HTTPException(status_code=409, detail="Set the project Dockerfile path in its profile first.")
    try:
        validate_shell_syntax(profile.start_command, "Start command")
        validate_shell_syntax(profile.seed_command, "Seed command")
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None
    if profile.seed_command.strip() and not profile.uses_database:
        raise HTTPException(status_code=422, detail="A seed command requires the project database to be enabled.")
    if not server or server.is_archived or not server.is_active or server.is_setup_pending:
        raise HTTPException(status_code=409, detail="Choose an active server.")
    if not can_access_server(user, server, "operator", database):
        raise HTTPException(status_code=404, detail="Server not found.")
    connection_is_ready = bool(server.ssh_host_key_fingerprint and (
        server.ssh_private_key_encrypted or (server.server_group and server.server_group.ssh_private_key_encrypted)
    ))
    if not connection_is_ready:
        raise HTTPException(status_code=409, detail="Configure SSH and verify the server host key first.")
    if not domain or not domain.is_active or domain.is_consumed:
        raise HTTPException(status_code=409, detail="Choose an active, unused domain.")
    if domain.server_id != server.id:
        raise HTTPException(status_code=409, detail="The selected domain is not assigned to this server.")
    repository = database.get(ProjectPoolRepository, project.repository_id)
    parsed_repo = urlsplit(repository.url if repository else "")
    if not parsed_repo.hostname or parsed_repo.scheme != "https" or parsed_repo.username or parsed_repo.password:
        raise HTTPException(status_code=422, detail="Development environments currently require an HTTPS repository URL.")
    if payload.ttl_minutes > profile.max_ttl_minutes:
        raise HTTPException(status_code=422, detail="Requested lifetime exceeds this project's maximum.")
    if payload.ttl_minutes < 15:
        raise HTTPException(status_code=422, detail="Environment lifetime must be at least 15 minutes.")

    try:
        check_domain_binding(domain, database)
    except Exception:
        database.rollback()
        raise HTTPException(status_code=503, detail="Could not check domain DNS readiness. Try again.") from None
    if domain.binding_status != "bound":
        raise HTTPException(status_code=409, detail="The domain must resolve to the selected server before the environment can start.")

    domain = database.scalar(select(ProjectPoolDomain).where(ProjectPoolDomain.id == domain.id).with_for_update())
    if not domain or not domain.is_active or domain.is_consumed:
        database.rollback()
        raise HTTPException(status_code=409, detail="The domain was reserved by another request.")
    environment = ProjectPoolEnvironment(
        public_id=str(uuid.uuid4()), project_id=project.id, server_id=server.id,
        domain_id=domain.id, domain_name=domain.domain, owner_user_id=user.id,
        branch=payload.branch, ttl_minutes=payload.ttl_minutes, operation="provision", status="queued",
        idempotency_key=payload.idempotency_key,
        expires_at=None,
        database_password_encrypted=(profile.database_password_encrypted or encrypt_credential(secrets.token_urlsafe(30))) if profile.uses_database else "",
    )
    domain.is_consumed = True
    database.add(environment)
    try:
        database.flush()
        add_event(database, environment, "request", "queued", f"Environment request accepted for {payload.branch}.", user.id)
        database.commit()
    except IntegrityError:
        database.rollback()
        existing = database.scalar(select(ProjectPoolEnvironment).where(
            ProjectPoolEnvironment.idempotency_key == payload.idempotency_key
        ))
        if existing and existing.owner_user_id == user.id:
            return serialize_environment(database, existing)
        raise HTTPException(status_code=409, detail="The domain or request key is already in use.") from None
    database.refresh(environment)
    return serialize_environment(database, environment)


@router.delete("/environments/{environment_id}", status_code=status.HTTP_202_ACCEPTED)
def delete_environment(
    environment_id: int, user: User = Depends(get_authenticated_user), database: Session = Depends(get_db),
):
    environment = database.scalar(
        select(ProjectPoolEnvironment).where(ProjectPoolEnvironment.id == environment_id).with_for_update()
    )
    if environment is None or (not user.is_admin and environment.owner_user_id != user.id):
        raise HTTPException(status_code=404, detail="Environment not found.")
    if environment.status == "deleted":
        return serialize_environment(database, environment)
    if environment.status == "failed":
        environment.status = "deleted"
        environment.deleted_at = environment.finished_at = utc_now()
        environment.database_password_encrypted = ""
        add_event(database, environment, "cleanup", "deleted", "Failed environment record archived after resources had already been cleaned up.", user.id)
        database.commit()
        return serialize_environment(database, environment)
    if environment.status in {"deleting", "cleanup_queued"}:
        return serialize_environment(database, environment)
    environment.operation = "delete"
    environment.status = "cleanup_queued"
    environment.last_error = ""
    add_event(database, environment, "request", "cleanup_queued", "Manual cleanup requested.", user.id)
    database.commit()
    return serialize_environment(database, environment)


@router.post("/environments/{environment_id}/retry", status_code=status.HTTP_202_ACCEPTED)
def retry_environment(
    environment_id: int, user: User = Depends(get_authenticated_user), database: Session = Depends(get_db),
):
    environment = database.scalar(
        select(ProjectPoolEnvironment).where(ProjectPoolEnvironment.id == environment_id).with_for_update()
    )
    if environment is None or (not user.is_admin and environment.owner_user_id != user.id):
        raise HTTPException(status_code=404, detail="Environment not found.")
    if environment.status not in {"failed", "cleanup_failed"}:
        raise HTTPException(status_code=409, detail="Only failed operations can be retried.")
    if environment.status == "cleanup_failed":
        environment.operation = "delete"
        environment.status = "cleanup_queued"
        message = "Cleanup retry requested."
    else:
        profile = database.scalar(select(ProjectPoolProfile).where(ProjectPoolProfile.project_id == environment.project_id))
        domain = database.scalar(select(ProjectPoolDomain).where(ProjectPoolDomain.id == environment.domain_id).with_for_update()) if environment.domain_id else None
        if not profile or not profile.dockerfile_path.strip() or not domain or not domain.is_active or domain.is_consumed:
            raise HTTPException(status_code=409, detail="Restore the project profile and an unused domain before retrying.")
        environment.operation = "provision"
        environment.status = "queued"
        environment.health_status = "pending"
        environment.ttl_minutes = profile.default_ttl_minutes
        environment.expires_at = None
        environment.database_password_encrypted=(profile.database_password_encrypted or encrypt_credential(secrets.token_urlsafe(30))) if profile.uses_database else ""
        environment.last_error = ""
        domain.is_consumed = True
        message = "Provisioning retry requested."
    add_event(database, environment, "request", environment.status, message, user.id)
    database.commit()
    return serialize_environment(database, environment)
