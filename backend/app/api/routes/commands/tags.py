"""Tags used to filter command projects."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin, require_feature_access
from app.api.routes.commands.common import project_access_condition
from app.db.models.commands import ServerCommandProject, ServerCommandTag
from app.db.models.users import User
from app.schemas.command_tags import CommandTagCreate

router = APIRouter(prefix="/api/v1/command-tags", tags=["server command tags"])


def serialize_tag(tag: ServerCommandTag) -> dict:
    return {"id": tag.id, "name": tag.name, "created_at": tag.created_at}


@router.get("")
def list_command_tags(
    user: User = Depends(require_feature_access("commands")),
    database: Session = Depends(get_db),
) -> list[dict]:
    query = select(ServerCommandTag)
    if not user.is_admin:
        access_condition = project_access_condition(user)
        accessible_project_tags = select(ServerCommandProject.tag_id).where(
            ServerCommandProject.tag_id.is_not(None)
        )
        if access_condition is not None:
            accessible_project_tags = accessible_project_tags.where(access_condition)
        query = query.where(ServerCommandTag.id.in_(
            accessible_project_tags
        ))
    tags = database.scalars(query.order_by(func.lower(ServerCommandTag.name), ServerCommandTag.id)).all()
    return [serialize_tag(tag) for tag in tags]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_command_tag(
    payload: CommandTagCreate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    name = payload.name.strip()
    exists = database.scalar(
        select(ServerCommandTag.id).where(func.lower(ServerCommandTag.name) == name.lower())
    )
    if exists:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A tag with this name already exists")

    tag = ServerCommandTag(name=name)
    database.add(tag)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A tag with this name already exists") from None
    database.refresh(tag)
    return serialize_tag(tag)
