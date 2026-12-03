"""Auto Deploy rules: options, CRUD, status, secret rotation and delivery history."""

import secrets
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin, require_feature_access, require_feature_resource
from app.api.routes.deployments.common import (
    serialize_auto_deployment,
    serialize_delivery,
    validate_command_selection,
)
from app.core.crypto import encrypt_credential
from app.db.models.commands import ServerCommand, ServerCommandProject
from app.db.models.deployments import AutoDeploymentDelivery, AutoDeploymentProject
from app.db.models.users import User
from app.schemas.deployments import AutoDeploymentPayload, AutoDeploymentStatusUpdate
from app.services.access.features import feature_permission_values
from app.services.commands.templates import project_variable_names

router = APIRouter(prefix="/api/v1/auto-deploy", tags=["auto deployment"])


PAGE_SIZE = 8


@router.get("/options/command-projects")
def list_command_project_options(
    deployment_id: int | None = Query(default=None, gt=0),
    user: User = Depends(require_feature_access("deployments")),
    database: Session = Depends(get_db),
) -> list[dict]:
    query = select(ServerCommandProject).where(ServerCommandProject.is_archived.is_(False))
    if not user.is_admin:
        if deployment_id is None:
            return []
        deployment = database.get(AutoDeploymentProject, deployment_id)
        if not deployment or deployment.is_archived:
            raise HTTPException(status_code=404, detail="Auto deployment project not found")
        require_feature_resource(user, "deployments", deployment.id)
        query = query.where(ServerCommandProject.id == deployment.command_project_id)
    projects = database.scalars(query.order_by(func.lower(ServerCommandProject.name), ServerCommandProject.id)).all()
    options = []
    for project in projects:
        commands = database.scalars(
            select(ServerCommand)
            .where(
                ServerCommand.project_id == project.id,
                ServerCommand.is_archived.is_(False),
            )
            .order_by(ServerCommand.order_index, ServerCommand.id)
        ).all()
        if commands:
            try:
                if project_variable_names([command.command_text for command in commands]):
                    continue
            except ValueError:
                continue
            options.append({
                "id": project.id,
                "name": project.name,
                "project_type": project.project_type,
                "commands": [
                    {"id": command.id, "name": command.name}
                    for command in commands
                ],
            })
    return options


@router.get("")
def list_auto_deployments(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=PAGE_SIZE, ge=1, le=PAGE_SIZE),
    user: User = Depends(require_feature_access("deployments")),
    database: Session = Depends(get_db),
) -> dict:
    conditions = [AutoDeploymentProject.is_archived.is_(False)]
    if not user.is_admin:
        values = feature_permission_values(user, "deployments")
        if "*" not in values:
            deployment_ids = [int(value) for value in values if value.isdigit() and int(value) > 0]
            conditions.append(AutoDeploymentProject.id.in_(deployment_ids) if deployment_ids else AutoDeploymentProject.id == -1)
    query = select(AutoDeploymentProject).where(*conditions)
    total = database.scalar(select(func.count(AutoDeploymentProject.id)).where(*conditions)) or 0
    total_pages = max(1, (total + page_size - 1) // page_size)
    effective_page = min(page, total_pages)
    projects = database.scalars(
        query.order_by(AutoDeploymentProject.updated_at.desc(), AutoDeploymentProject.id.desc())
        .offset((effective_page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [serialize_auto_deployment(database, project) for project in projects],
        "total": total,
        "page": effective_page,
        "page_size": page_size,
        "total_pages": total_pages,
    }


@router.post("", status_code=status.HTTP_201_CREATED)
def create_auto_deployment(
    payload: AutoDeploymentPayload,
    user: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    validate_command_selection(database, payload.command_project_id, payload.command_id)
    secret = secrets.token_urlsafe(32)
    project = AutoDeploymentProject(
        name=payload.name,
        provider=payload.provider,
        repository_url=payload.repository_url,
        branch=payload.branch,
        trigger_event=payload.trigger_event,
        command_project_id=payload.command_project_id,
        command_id=payload.command_id,
        webhook_id=uuid.uuid4().hex,
        webhook_secret_encrypted=encrypt_credential(secret),
        is_active=payload.is_active,
        created_by_user_id=user.id,
    )
    database.add(project)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(
            status_code=409,
            detail="An Auto deployment rule already exists for this repository, branch, and event",
        ) from None
    database.refresh(project)
    return {**serialize_auto_deployment(database, project), "webhook_secret": secret}


@router.get("/{project_id}")
def get_auto_deployment(
    project_id: int,
    user: User = Depends(require_feature_access("deployments")),
    database: Session = Depends(get_db),
) -> dict:
    project = database.get(AutoDeploymentProject, project_id)
    if not project or project.is_archived:
        raise HTTPException(status_code=404, detail="Auto deployment project not found")
    require_feature_resource(user, "deployments", project.id)
    return serialize_auto_deployment(database, project)


@router.put("/{project_id}")
def update_auto_deployment(
    project_id: int,
    payload: AutoDeploymentPayload,
    user: User = Depends(require_feature_access("deployments")),
    database: Session = Depends(get_db),
) -> dict:
    project = database.get(AutoDeploymentProject, project_id)
    if not project or project.is_archived:
        raise HTTPException(status_code=404, detail="Auto deployment project not found")
    require_feature_resource(user, "deployments", project.id)
    if not user.is_admin and (
        payload.command_project_id != project.command_project_id or payload.command_id != project.command_id
    ):
        raise HTTPException(status_code=403, detail="Assigned users cannot change the deployment command")
    validate_command_selection(database, payload.command_project_id, payload.command_id)
    project.name = payload.name
    project.provider = payload.provider
    project.repository_url = payload.repository_url
    project.branch = payload.branch
    project.trigger_event = payload.trigger_event
    project.command_project_id = payload.command_project_id
    project.command_id = payload.command_id
    project.is_active = payload.is_active
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(
            status_code=409,
            detail="An Auto deployment rule already exists for this repository, branch, and event",
        ) from None
    database.refresh(project)
    return serialize_auto_deployment(database, project)


@router.patch("/{project_id}/status")
def update_auto_deployment_status(
    project_id: int,
    payload: AutoDeploymentStatusUpdate,
    user: User = Depends(require_feature_access("deployments")),
    database: Session = Depends(get_db),
) -> dict:
    project = database.get(AutoDeploymentProject, project_id)
    if not project or project.is_archived:
        raise HTTPException(status_code=404, detail="Auto deployment project not found")
    require_feature_resource(user, "deployments", project.id)
    project.is_active = payload.is_active
    database.commit()
    database.refresh(project)
    return serialize_auto_deployment(database, project)


@router.post("/{project_id}/rotate-secret")
def rotate_auto_deployment_secret(
    project_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    project = database.get(AutoDeploymentProject, project_id)
    if not project or project.is_archived:
        raise HTTPException(status_code=404, detail="Auto deployment project not found")
    secret = secrets.token_urlsafe(32)
    project.webhook_secret_encrypted = encrypt_credential(secret)
    database.commit()
    database.refresh(project)
    return {"project": serialize_auto_deployment(database, project), "webhook_secret": secret}


@router.delete("/{project_id}")
def archive_auto_deployment(
    project_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    project = database.get(AutoDeploymentProject, project_id)
    if not project or project.is_archived:
        raise HTTPException(status_code=404, detail="Auto deployment project not found")
    project.is_active = False
    project.is_archived = True
    database.commit()
    return {"ok": True}


@router.get("/{project_id}/deliveries")
def list_auto_deployment_deliveries(
    project_id: int,
    limit: int = Query(default=20, ge=1, le=100),
    user: User = Depends(require_feature_access("deployments")),
    database: Session = Depends(get_db),
) -> list[dict]:
    project = database.get(AutoDeploymentProject, project_id)
    if not project or project.is_archived:
        raise HTTPException(status_code=404, detail="Auto deployment project not found")
    require_feature_resource(user, "deployments", project.id)
    deliveries = database.scalars(
        select(AutoDeploymentDelivery)
        .where(AutoDeploymentDelivery.project_id == project_id)
        .order_by(AutoDeploymentDelivery.received_at.desc(), AutoDeploymentDelivery.id.desc())
        .limit(limit)
    ).all()
    return [serialize_delivery(database, delivery) for delivery in deliveries]
