"""Server group roles (viewer, operator, maintainer) and the checks built on them."""

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models.servers import MonitoredServer, ServerGroupMembership
from app.db.models.users import User

ROLE_LEVELS = {"viewer": 1, "operator": 2, "maintainer": 3}


def can_access_server(user: User, server: MonitoredServer, minimum_role: str = "viewer", database: Session | None = None) -> bool:
    if user.is_admin:
        return True
    if not database or not server.group_id:
        return False
    membership = database.scalar(
        select(ServerGroupMembership).where(
            ServerGroupMembership.group_id == server.group_id,
            ServerGroupMembership.user_id == user.id,
        )
    )
    return bool(membership and ROLE_LEVELS.get(membership.role, 0) >= ROLE_LEVELS.get(minimum_role, 99))


def require_server_access(user: User, server: MonitoredServer, minimum_role: str = "viewer", database: Session | None = None) -> None:
    if not can_access_server(user, server, minimum_role, database):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")


def visible_server_filter(user: User, database: Session):
    if user.is_admin:
        return None
    group_ids = select(ServerGroupMembership.group_id).where(ServerGroupMembership.user_id == user.id)
    return MonitoredServer.group_id.in_(group_ids)
