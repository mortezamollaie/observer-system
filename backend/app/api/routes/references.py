"""Reference projects: logos, details and the sources where each project lives."""

import base64
import binascii
import io
import logging
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import FileResponse
from PIL import Image, UnidentifiedImageError
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.api.deps import get_db, require_admin
from app.core.config import get_settings
from app.db.models.references import ProjectSource, ReferenceProject
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.references import ProjectInput, ProjectSourceInput

router = APIRouter(prefix="/api/v1/reference-projects", tags=["reference projects"])


logger = logging.getLogger(__name__)


def media_root():
    return Path(get_settings().project_media_dir)


def remove_logo(filename):
    if filename:
        try:
            (media_root() / Path(filename).name).unlink(missing_ok=True)
        except OSError:
            logger.exception("Could not remove unused project logo")


def save_logo(encoded):
    if encoded is None:
        return None
    try:
        data = base64.b64decode(encoded, validate=True)
        if len(data) > 2 * 1024 * 1024:
            raise ValueError()
        with Image.open(io.BytesIO(data)) as image:
            if image.format not in {"PNG", "JPEG", "WEBP"} or image.width * image.height > 16000000:
                raise ValueError()
            image.load()
            image.thumbnail((1024, 1024))
            output = io.BytesIO()
            image.convert("RGBA").save(output, format="PNG")
    except (ValueError, binascii.Error, UnidentifiedImageError, OSError, Image.DecompressionBombError):
        raise HTTPException(422, "Choose a valid PNG, JPEG or WebP logo up to 2 MB and 16 megapixels") from None
    filename = f"{uuid.uuid4().hex}.png"
    root = media_root()
    try:
        root.mkdir(parents=True, exist_ok=True)
        (root / filename).write_bytes(output.getvalue())
    except OSError:
        remove_logo(filename)
        raise HTTPException(503, "Project logo storage is unavailable. Check the server media mount.") from None
    return filename


def serialize(project):
    return {"id": project.id, "name": project.name, "description": project.description,
            "logo_url": f"/api/v1/reference-projects/{project.id}/logo?v={project.logo_filename}" if project.logo_filename else None,
            "source_count": len(project.sources),
            "created_at": project.created_at, "updated_at": project.updated_at}


def get_source_project(database, project_id):
    project = database.get(ReferenceProject, project_id)
    if project is None:
        raise HTTPException(404, "Project not found")
    return project


def get_project_source(database, project_id, source_id):
    source = database.scalar(select(ProjectSource).where(
        ProjectSource.id == source_id, ProjectSource.project_id == project_id
    ).with_for_update())
    if source is None:
        raise HTTPException(404, "Project source not found")
    return source


def validate_source_server(database, server_id):
    server = database.get(MonitoredServer, server_id)
    if server is None or server.is_archived or server.is_setup_pending:
        raise HTTPException(422, "Choose an available server")
    return server


def serialize_source(source):
    return {"id": source.id, "project_id": source.project_id, "name": source.name,
            "domain": source.domain, "location_type": source.location_type,
            "server_id": source.server_id,
            "server_name": source.server.name if source.server else None,
            "external_title": source.external_title, "external_ip": source.external_ip,
            "location_text": source.location_text, "repository_url": source.repository_url,
            "port": source.port}


def get_project(database, project_id):
    project = database.scalar(select(ReferenceProject).where(ReferenceProject.id == project_id).with_for_update())
    if project is None:
        raise HTTPException(404, "Project not found")
    return project


@router.get("")
def list_projects(_: User = Depends(require_admin), database: Session = Depends(get_db)):
    projects = database.scalars(select(ReferenceProject).options(selectinload(ReferenceProject.sources)).order_by(ReferenceProject.name, ReferenceProject.id)).all()
    return [serialize(project) for project in projects]


@router.get("/{project_id}/sources")
def list_project_sources(project_id: int, _: User = Depends(require_admin), database: Session = Depends(get_db)):
    get_source_project(database, project_id)
    sources = database.scalars(
        select(ProjectSource).where(ProjectSource.project_id == project_id)
        .order_by(ProjectSource.name, ProjectSource.id)
    ).all()
    return [serialize_source(source) for source in sources]


@router.post("/{project_id}/sources", status_code=201)
def create_project_source(project_id: int, payload: ProjectSourceInput, _: User = Depends(require_admin), database: Session = Depends(get_db)):
    get_source_project(database, project_id)
    if payload.location_type == "server":
        validate_source_server(database, payload.server_id)
    source = ProjectSource(project_id=project_id, name=payload.name, domain=payload.domain,
                           location_type=payload.location_type, server_id=payload.server_id,
                           external_title=payload.external_title, external_ip=payload.external_ip,
                           location_text=payload.location_text, repository_url=payload.repository_url,
                           port=payload.port)
    database.add(source)
    database.commit()
    database.refresh(source)
    return serialize_source(source)


@router.put("/{project_id}/sources/{source_id}")
def edit_project_source(project_id: int, source_id: int, payload: ProjectSourceInput, _: User = Depends(require_admin), database: Session = Depends(get_db)):
    source = get_project_source(database, project_id, source_id)
    if payload.location_type == "server":
        validate_source_server(database, payload.server_id)
    source.name, source.domain = payload.name, payload.domain
    source.location_type, source.server_id = payload.location_type, payload.server_id
    source.external_title, source.external_ip = payload.external_title, payload.external_ip
    source.location_text, source.repository_url, source.port = payload.location_text, payload.repository_url, payload.port
    database.commit()
    database.refresh(source)
    return serialize_source(source)


@router.delete("/{project_id}/sources/{source_id}", status_code=204)
def delete_project_source(project_id: int, source_id: int, _: User = Depends(require_admin), database: Session = Depends(get_db)):
    source = get_project_source(database, project_id, source_id)
    database.delete(source)
    database.commit()
    return Response(status_code=204)


@router.get("/{project_id}/logo")
def logo(project_id: int, _: User = Depends(require_admin), database: Session = Depends(get_db)):
    project = database.get(ReferenceProject, project_id)
    if project is None or not project.logo_filename or not (media_root() / project.logo_filename).is_file():
        raise HTTPException(404, "Project logo not found")
    return FileResponse(media_root() / project.logo_filename, media_type="image/png", headers={"X-Content-Type-Options": "nosniff"})


@router.post("", status_code=201)
def create_project(payload: ProjectInput, _: User = Depends(require_admin), database: Session = Depends(get_db)):
    filename = save_logo(payload.logo_base64)
    project = ReferenceProject(name=payload.name, description=payload.description, logo_filename=filename)
    database.add(project)
    try:
        database.commit()
    except Exception:
        database.rollback()
        remove_logo(filename)
        raise
    database.refresh(project)
    return serialize(project)


@router.put("/{project_id}")
def edit_project(project_id: int, payload: ProjectInput, _: User = Depends(require_admin), database: Session = Depends(get_db)):
    project = get_project(database, project_id)
    old = project.logo_filename
    new = save_logo(payload.logo_base64) if payload.logo_base64 is not None else old
    project.name, project.description, project.logo_filename = payload.name, payload.description, new
    try:
        database.commit()
    except Exception:
        database.rollback()
        if new != old:
            remove_logo(new)
        raise
    if new != old:
        remove_logo(old)
    database.refresh(project)
    return serialize(project)


@router.delete("/{project_id}", status_code=204)
def delete_project(project_id: int, _: User = Depends(require_admin), database: Session = Depends(get_db)):
    project = get_project(database, project_id)
    filename = project.logo_filename
    database.delete(project)
    database.commit()
    remove_logo(filename)
    return Response(status_code=204)
