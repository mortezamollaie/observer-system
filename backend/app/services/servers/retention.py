"""Removal of expired check history, log snapshots and metric samples."""

from datetime import timedelta

from sqlalchemy import delete

from app.core.clock import utc_now
from app.db.models.commands import ServerCommandRun
from app.db.models.servers import (
    ServerAuditEvent,
    ServerCheckHistory,
    ServerLogSnapshot,
    ServerMetricsSample,
    ServerOutage,
    ServerProbeHistory,
)
from app.db.session import SessionLocal


def prune_server_check_history(retention_days: int = 180) -> int:
    """Keep extended server activity and audit histories bounded to 180 days."""
    cutoff = utc_now() - timedelta(days=retention_days)
    with SessionLocal() as database:
        result = database.execute(
            delete(ServerCheckHistory).where(ServerCheckHistory.checked_at < cutoff)
        )
        command_result = database.execute(
            delete(ServerCommandRun).where(ServerCommandRun.started_at < cutoff)
        )
        probe_result = database.execute(
            delete(ServerProbeHistory).where(ServerProbeHistory.checked_at < cutoff)
        )
        audit_result = database.execute(
            delete(ServerAuditEvent).where(ServerAuditEvent.started_at < cutoff)
        )
        outage_result = database.execute(
            delete(ServerOutage).where(
                ServerOutage.resolved_at.is_not(None),
                ServerOutage.resolved_at < cutoff,
            )
        )
        database.commit()
        return sum(value.rowcount or 0 for value in (
            result, command_result, probe_result,
            audit_result, outage_result,
        ))


def prune_server_log_history(retention_days: int = 7) -> int:
    """Delete saved server log query history older than the one-week retention window."""
    cutoff = utc_now() - timedelta(days=retention_days)
    with SessionLocal() as database:
        result = database.execute(
            delete(ServerLogSnapshot).where(ServerLogSnapshot.queried_at < cutoff)
        )
        database.commit()
        return result.rowcount or 0


def prune_server_metrics_samples(retention_days: int = 7) -> int:
    """Delete CPU, memory, and other resource samples older than one week."""
    cutoff = utc_now() - timedelta(days=retention_days)
    with SessionLocal() as database:
        result = database.execute(
            delete(ServerMetricsSample).where(ServerMetricsSample.collected_at < cutoff)
        )
        database.commit()
        return result.rowcount or 0
