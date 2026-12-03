"""Initial and repaired data written at API startup.

Normalizes stored feature permissions, keeps a bootstrap administrator available
and creates the singleton monitoring settings row.
"""

import logging

from sqlalchemy import select

from app.core.config import Settings
from app.core.security import hash_password
from app.db.models.commands import ServerCommandProject
from app.db.models.deployments import AutoDeploymentProject
from app.db.models.monitoring import MonitoringSettings
from app.db.models.servers import MonitoredServer, ServerContainer
from app.db.models.users import User
from app.db.session import SessionLocal

logger = logging.getLogger(__name__)


def seed_initial_data(settings: Settings) -> None:
    """Apply idempotent data fixes and bootstrap records."""
    with SessionLocal() as database:
        legacy_item_ids = {
            "commands": [str(value) for value in database.scalars(
                select(ServerCommandProject.id).where(ServerCommandProject.is_archived.is_(False))
            ).all()],
            "deployments": [str(value) for value in database.scalars(
                select(AutoDeploymentProject.id).where(AutoDeploymentProject.is_archived.is_(False))
            ).all()],
            "containers": [
                f"{server_id}:{container_id}"
                for server_id, container_id in database.execute(
                    select(ServerContainer.server_id, ServerContainer.container_id)
                    .join(MonitoredServer, MonitoredServer.id == ServerContainer.server_id)
                    .where(MonitoredServer.is_archived.is_(False), MonitoredServer.is_setup_pending.is_(False))
                ).all()
            ],
        }
        for existing_user in database.scalars(select(User)).all():
            saved_permissions = existing_user.feature_permissions or {}
            normalized_permissions = {}
            for feature, available_ids in legacy_item_ids.items():
                value = saved_permissions.get(feature, [])
                if value is True:
                    normalized_permissions[feature] = available_ids
                elif isinstance(value, list):
                    normalized_permissions[feature] = list(dict.fromkeys(
                        str(item) for item in value
                        if isinstance(item, (str, int)) and not isinstance(item, bool)
                    ))
                else:
                    normalized_permissions[feature] = []
            if normalized_permissions != saved_permissions:
                existing_user.feature_permissions = normalized_permissions

        # The configured administrator is only a bootstrap and recovery account: it is
        # created or restored when no active administrator remains, so renaming or
        # retiring it from the Users page sticks across restarts.
        active_admin_exists = database.scalar(
            select(User.id).where(User.is_admin.is_(True), User.is_active.is_(True)).limit(1)
        ) is not None
        if not active_admin_exists:
            existing_user = database.query(User).filter(User.email == settings.admin_email.lower()).first()
            if existing_user is None:
                database.add(
                    User(
                        full_name=settings.admin_name,
                        email=settings.admin_email.lower(),
                        hashed_password=hash_password(settings.admin_password),
                        is_admin=True,
                    )
                )
            else:
                logger.warning("No active administrator found; restoring %s from ADMIN_EMAIL and ADMIN_PASSWORD", existing_user.email)
                existing_user.is_admin = True
                existing_user.is_active = True
                existing_user.hashed_password = hash_password(settings.admin_password)
                existing_user.token_version += 1
        monitoring_settings = database.get(MonitoringSettings, 1)
        if monitoring_settings is None:
            database.add(
                MonitoringSettings(
                    id=1,
                    server_check_interval_minutes=settings.server_check_interval_minutes,
                )
            )
            database.flush()
            monitoring_settings = database.get(MonitoringSettings, 1)
        database.query(MonitoredServer).update(
            {MonitoredServer.ssh_check_interval_minutes: monitoring_settings.server_check_interval_minutes},
            synchronize_session=False,
        )
        database.commit()
