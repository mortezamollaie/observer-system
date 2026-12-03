"""TCP, HTTP and HTTPS service probes for a server."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db
from app.api.routes.servers.common import get_accessible_server
from app.db.models.servers import ServerProbe
from app.db.models.users import User
from app.schemas.server_operations import ProbePayload, ProbeUpdate
from app.services.servers.probes import check_server_probe, serialize_probe

router = APIRouter(prefix="/api/v1/servers", tags=["server tools"])


@router.get("/{server_id}/probes")
def list_probes(
    server_id: int,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> list[dict]:
    get_accessible_server(database, user, server_id)
    probes = database.scalars(select(ServerProbe).where(ServerProbe.server_id == server_id).order_by(ServerProbe.name)).all()
    return [serialize_probe(probe, database) for probe in probes]


@router.post("/{server_id}/probes", status_code=201)
def create_probe(
    server_id: int,
    payload: ProbePayload,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    get_accessible_server(database, user, server_id, "maintainer")
    probe = ServerProbe(server_id=server_id, **payload.model_dump())
    database.add(probe)
    database.commit()
    database.refresh(probe)
    return serialize_probe(probe, database)


@router.patch("/{server_id}/probes/{probe_id}")
def update_probe(
    server_id: int,
    probe_id: int,
    payload: ProbeUpdate,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    get_accessible_server(database, user, server_id, "maintainer")
    probe = database.get(ServerProbe, probe_id)
    if not probe or probe.server_id != server_id:
        raise HTTPException(status_code=404, detail="Service check not found")
    probe.is_active = payload.is_active
    database.commit()
    return serialize_probe(probe, database)


@router.delete("/{server_id}/probes/{probe_id}", status_code=204)
def delete_probe(
    server_id: int,
    probe_id: int,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> None:
    get_accessible_server(database, user, server_id, "maintainer")
    probe = database.get(ServerProbe, probe_id)
    if not probe or probe.server_id != server_id:
        raise HTTPException(status_code=404, detail="Service check not found")
    database.delete(probe)
    database.commit()


@router.post("/{server_id}/probes/{probe_id}/check")
def check_probe_now(
    server_id: int,
    probe_id: int,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    get_accessible_server(database, user, server_id, "operator")
    probe = database.get(ServerProbe, probe_id)
    if not probe or probe.server_id != server_id:
        raise HTTPException(status_code=404, detail="Service check not found")
    result = check_server_probe(probe_id)
    if not result:
        raise HTTPException(status_code=409, detail="Service check is disabled or its server is unavailable")
    return result
