"""Server groups and member roles."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.core.crypto import encrypt_credential
from app.db.models.servers import MonitoredServer, ServerGroup, ServerGroupMembership
from app.db.models.users import User
from app.schemas.server_groups import GroupPayload, MembershipPayload
from app.services.servers.containers import invalidate_server_container_snapshot

router = APIRouter(prefix="/api/v1/server-groups", tags=["server groups"])




def serialize_group(database: Session, group: ServerGroup) -> dict:
    members = database.scalars(
        select(ServerGroupMembership).where(ServerGroupMembership.group_id == group.id)
    ).all()
    servers = database.scalars(select(MonitoredServer).where(MonitoredServer.group_id == group.id)).all()
    users = {user.id: user for user in database.scalars(select(User).where(User.id.in_([m.user_id for m in members]))).all()} if members else {}
    return {
        "id": group.id,
        "name": group.name,
        "description": group.description,
        "ssh_username": group.ssh_username,
        "ssh_port": group.ssh_port,
        "ssh_credentials_configured": bool(group.ssh_private_key_encrypted),
        "server_count": len(servers),
        "members": [
            {"user_id": member.user_id, "full_name": users[member.user_id].full_name, "email": users[member.user_id].email, "role": member.role}
            for member in members if member.user_id in users
        ],
    }


@router.get("")
def list_groups(_: User = Depends(require_admin), database: Session = Depends(get_db)) -> list[dict]:
    groups = database.scalars(select(ServerGroup).order_by(ServerGroup.name)).all()
    return [serialize_group(database, group) for group in groups]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_group(payload: GroupPayload, _: User = Depends(require_admin), database: Session = Depends(get_db)) -> dict:
    group = ServerGroup(
        name=payload.name.strip(),
        description=payload.description.strip(),
        ssh_username=payload.ssh_username.strip(),
        ssh_port=payload.ssh_port,
        ssh_private_key_encrypted=encrypt_credential(payload.ssh_private_key) if payload.ssh_private_key else "",
    )
    if not group.name:
        raise HTTPException(status_code=422, detail="Group name cannot be blank")
    database.add(group)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=409, detail="A server group with this name already exists") from None
    database.refresh(group)
    return serialize_group(database, group)


@router.patch("/{group_id}")
def update_group(group_id: int, payload: GroupPayload, _: User = Depends(require_admin), database: Session = Depends(get_db)) -> dict:
    group = database.get(ServerGroup, group_id)
    if not group:
        raise HTTPException(status_code=404, detail="Server group not found")
    ssh_config_changed = (
        group.ssh_username != payload.ssh_username.strip()
        or group.ssh_port != payload.ssh_port
        or bool(payload.ssh_private_key)
    )
    group.name = payload.name.strip()
    group.description = payload.description.strip()
    group.ssh_username = payload.ssh_username.strip()
    group.ssh_port = payload.ssh_port
    if payload.ssh_private_key:
        group.ssh_private_key_encrypted = encrypt_credential(payload.ssh_private_key)
    if ssh_config_changed:
        for server in database.scalars(select(MonitoredServer).where(MonitoredServer.group_id == group.id)):
            server.docker_access_status = "unknown"
            server.ssh_sudo_available = None
            server.docker_access_checked_at = None
            invalidate_server_container_snapshot(database, server)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=409, detail="A server group with this name already exists") from None
    return serialize_group(database, group)


@router.delete("/{group_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_group(group_id: int, _: User = Depends(require_admin), database: Session = Depends(get_db)) -> None:
    group = database.get(ServerGroup, group_id)
    if not group:
        raise HTTPException(status_code=404, detail="Server group not found")
    for server in database.scalars(select(MonitoredServer).where(MonitoredServer.group_id == group_id)):
        server.group_id = None
        server.docker_access_status = "unknown"
        server.ssh_sudo_available = None
        server.docker_access_checked_at = None
        invalidate_server_container_snapshot(database, server)
    database.delete(group)
    database.commit()


@router.put("/{group_id}/members/{user_id}")
def upsert_member(group_id: int, user_id: int, payload: MembershipPayload, _: User = Depends(require_admin), database: Session = Depends(get_db)) -> dict:
    if not database.get(ServerGroup, group_id):
        raise HTTPException(status_code=404, detail="Server group not found")
    if not database.get(User, user_id):
        raise HTTPException(status_code=404, detail="User not found")
    membership = database.scalar(
        select(ServerGroupMembership).where(
            ServerGroupMembership.group_id == group_id,
            ServerGroupMembership.user_id == user_id,
        )
    )
    if membership:
        membership.role = payload.role
    else:
        database.add(ServerGroupMembership(group_id=group_id, user_id=user_id, role=payload.role))
    database.commit()
    return next(item for item in serialize_group(database, database.get(ServerGroup, group_id))["members"] if item["user_id"] == user_id)


@router.delete("/{group_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(group_id: int, user_id: int, _: User = Depends(require_admin), database: Session = Depends(get_db)) -> None:
    membership = database.scalar(
        select(ServerGroupMembership).where(
            ServerGroupMembership.group_id == group_id,
            ServerGroupMembership.user_id == user_id,
        )
    )
    if not membership:
        raise HTTPException(status_code=404, detail="Group membership not found")
    database.delete(membership)
    database.commit()
