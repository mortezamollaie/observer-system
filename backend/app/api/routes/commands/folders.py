"""Nested folders that organize command projects."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin, require_feature_access
from app.api.routes.commands.common import project_access_condition, require_project_role
from app.db.models.commands import ServerCommandFolder, ServerCommandProject
from app.db.models.users import User
from app.schemas.command_folders import FolderCreate, FolderRename, ProjectFolderUpdate

router = APIRouter(prefix="/api/v1/command-folders", tags=["command folders"])


@router.get("")
def list_folders(user: User = Depends(require_feature_access("commands")), database: Session = Depends(get_db)):
    folders = database.scalars(select(ServerCommandFolder).order_by(func.lower(ServerCommandFolder.name), ServerCommandFolder.id)).all()
    conditions = [ServerCommandProject.is_archived.is_(False)]
    access = project_access_condition(user)
    if access is not None:
        conditions.append(access)
    counts = dict(database.execute(select(ServerCommandProject.folder_id, func.count()).where(*conditions).group_by(ServerCommandProject.folder_id)).all())
    parents = {folder.id: folder.parent_id for folder in folders}
    visible = set(parents) if user.is_admin else set()
    for folder_id in counts:
        while folder_id is not None and folder_id not in visible:
            visible.add(folder_id)
            folder_id = parents.get(folder_id)
    return [{"id": f.id, "name": f.name, "parent_id": f.parent_id, "project_count": counts.get(f.id, 0),
             "folder_count": sum(child.parent_id == f.id and child.id in visible for child in folders)}
            for f in folders if f.id in visible]


@router.post("", status_code=201)
def create_folder(payload: FolderCreate, _: User = Depends(require_admin), database: Session = Depends(get_db)):
    if payload.parent_id is not None and not database.get(ServerCommandFolder, payload.parent_id):
        raise HTTPException(status_code=404, detail="Parent folder not found")
    folder = ServerCommandFolder(**payload.model_dump())
    database.add(folder)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=409, detail="A folder with this name already exists here") from None
    database.refresh(folder)
    return {"id": folder.id, "name": folder.name, "parent_id": folder.parent_id}


@router.patch("/{folder_id}")
def rename_folder(folder_id: int, payload: FolderRename, _: User = Depends(require_admin), database: Session = Depends(get_db)):
    folder = database.scalar(select(ServerCommandFolder).where(ServerCommandFolder.id == folder_id).with_for_update())
    if folder is None:
        raise HTTPException(status_code=404, detail="Command folder not found")
    folder.name = payload.name
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=409, detail="A folder with this name already exists here") from None
    database.refresh(folder)
    return {"id": folder.id, "name": folder.name, "parent_id": folder.parent_id}


@router.delete("/{folder_id}")
def delete_folder(folder_id: int, _: User = Depends(require_admin), database: Session = Depends(get_db)):
    folder = database.scalar(select(ServerCommandFolder).where(ServerCommandFolder.id == folder_id).with_for_update())
    if folder is None:
        raise HTTPException(status_code=404, detail="Command folder not found")
    parent_id = folder.parent_id
    children = database.scalars(select(ServerCommandFolder).where(ServerCommandFolder.parent_id == folder.id).order_by(ServerCommandFolder.id).with_for_update()).all()
    # Keep every child folder, including when its name already exists in the destination.
    occupied = {name.lower() for name in database.scalars(select(ServerCommandFolder.name).where(ServerCommandFolder.parent_id == parent_id)).all()}
    for child in children:
        original = child.name
        candidate = original
        number = 2
        while candidate.lower() in occupied:
            suffix = f" ({number})"
            candidate = original[:120 - len(suffix)] + suffix
            number += 1
        child.name = candidate
        child.parent_id = parent_id
        occupied.add(candidate.lower())
    try:
        moved = database.execute(update(ServerCommandProject).where(ServerCommandProject.folder_id == folder.id).values(folder_id=parent_id)).rowcount
        database.flush()
        database.delete(folder)
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=409, detail="Folder contents changed while deleting. Refresh and try again.") from None
    return {"id": folder_id, "parent_id": parent_id, "moved_projects": moved, "moved_folders": len(children)}


@router.put("/projects/{project_id}")
def move_project(project_id: int, payload: ProjectFolderUpdate, user: User = Depends(require_feature_access("commands")), database: Session = Depends(get_db)):
    project = require_project_role(user, project_id, database, "editor")
    if payload.folder_id is not None and not database.get(ServerCommandFolder, payload.folder_id):
        raise HTTPException(status_code=404, detail="Destination folder not found")
    project.folder_id = payload.folder_id
    database.commit()
    return {"id": project.id, "folder_id": project.folder_id}
