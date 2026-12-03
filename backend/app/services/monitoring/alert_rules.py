"""Alert state, quiet hours and maintenance suppression shared by webhook and SMS alerts."""

from datetime import datetime, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select

from app.db.models.monitoring import ServerAlertConfig, ServerOutageNotificationState
from app.db.models.servers import ServerMaintenanceWindow


def _inside_quiet_hours(config: ServerAlertConfig, now: datetime) -> bool:
    if not config.quiet_start or not config.quiet_end:
        return False
    try:
        local_time = now.astimezone(ZoneInfo(config.timezone)).strftime("%H:%M")
    except ZoneInfoNotFoundError:
        return False
    start, end = config.quiet_start, config.quiet_end
    return start <= local_time < end if start <= end else local_time >= start or local_time < end


def alerts_suppressed(database, config: ServerAlertConfig, server_id: int, now: datetime) -> bool:
    if _inside_quiet_hours(config, now):
        return True
    return database.scalar(
        select(ServerMaintenanceWindow.id).where(
            ServerMaintenanceWindow.server_id == server_id,
            ServerMaintenanceWindow.starts_at <= now,
            ServerMaintenanceWindow.ends_at > now,
        ).limit(1)
    ) is not None


def maintenance_active(database, server_id: int, now: datetime) -> bool:
    return database.scalar(
        select(ServerMaintenanceWindow.id).where(
            ServerMaintenanceWindow.server_id == server_id,
            ServerMaintenanceWindow.starts_at <= now,
            ServerMaintenanceWindow.ends_at > now,
        ).limit(1)
    ) is not None


def alert_state(database, server_id: int, key: str) -> ServerOutageNotificationState:
    value = database.scalar(
        select(ServerOutageNotificationState).where(
            ServerOutageNotificationState.server_id == server_id,
            ServerOutageNotificationState.alert_key == key,
        )
    )
    if value:
        return value
    value = ServerOutageNotificationState(server_id=server_id, alert_key=key)
    database.add(value)
    database.flush()
    return value


def as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)
