"""Webhook alerts for outages, resource thresholds and failing probes."""

import json
import logging
from datetime import datetime

from sqlalchemy import select

from app.core.clock import utc_now
from app.core.crypto import decrypt_credential
from app.core.webhook import post_webhook
from app.db.models.monitoring import ServerAlertConfig, ServerSmsAlertConfig, SmsProviderSettings
from app.db.models.servers import (
    MonitoredServer,
    ServerMetricsSample,
    ServerOutage,
    ServerProbe,
    ServerProbeHistory,
)
from app.db.session import SessionLocal
from app.services.monitoring.alert_rules import alert_state, alerts_suppressed
from app.services.monitoring.sms_alerts import evaluate_sms_alert

logger = logging.getLogger(__name__)


_METRIC_RULES = {
    "cpu": ("cpu_percent", "cpu_threshold", "%"),
    "memory": ("memory_percent", "memory_threshold", "%"),
    "disk": ("disk_percent", "disk_threshold", "%"),
    "network_rx": ("network_rx_bytes_per_second", "network_rx_threshold_bytes", "B/s"),
    "network_tx": ("network_tx_bytes_per_second", "network_tx_threshold_bytes", "B/s"),
}


def _deliver(config: ServerAlertConfig, server: MonitoredServer, event: str, message: str) -> bool:
    if not config.webhook_url_encrypted:
        return False
    try:
        target = decrypt_credential(config.webhook_url_encrypted)
        body = json.dumps({
            "text": f"[Observer · {config.channel_name}] {server.name}: {message}",
            "content": f"[Observer · {config.channel_name}] {server.name}: {message}",
            "event": event,
        }).encode()
        return post_webhook(target, body, timeout=5)
    except Exception as error:
        # Any delivery error, such as http.client.HTTPException or a decrypt failure, only fails this
        # alert; letting it escape would roll back alerts already sent this pass and skip the SMS.
        logger.warning("Unable to deliver server alert for server_id=%s (%s)", server.id, type(error).__name__)
        return False


def _transition(database, config, server, state, desired: bool, now: datetime, detail: str) -> None:
    if state.active == desired:
        return
    if not desired and not config.notify_recovery:
        state.active = False
        return
    if alerts_suppressed(database, config, server.id, now):
        return
    event = "firing" if desired else "resolved"
    if _deliver(config, server, event, detail):
        state.active = desired
        state.last_notified_at = now


def _evaluate_server_alerts_for_server(database, server, now: datetime) -> None:
    config = database.scalar(
        select(ServerAlertConfig).where(ServerAlertConfig.server_id == server.id)
    )
    if config and config.webhook_url_encrypted:
        outage = database.scalar(
            select(ServerOutage).where(
                ServerOutage.server_id == server.id,
                ServerOutage.resolved_at.is_(None),
            ).order_by(ServerOutage.started_at.desc()).limit(1)
        )
        outage_state = alert_state(database, server.id, "connectivity")
        outage_active = bool(outage and outage.failure_count >= config.failure_threshold)
        outage_message = (
            f"SSH has failed {outage.failure_count} consecutive checks since {outage.started_at.isoformat()}."
            if outage_active else f"SSH connection recovered at {now.isoformat()}."
        )
        _transition(database, config, server, outage_state, outage_active, now, outage_message)

        for alert_key, (field, threshold_field, unit) in _METRIC_RULES.items():
            threshold = getattr(config, threshold_field)
            if threshold is None:
                continue
            # Failed checks carry no metrics, so they neither resolve nor re-fire a metric alert.
            samples = database.scalars(
                select(ServerMetricsSample)
                .where(ServerMetricsSample.server_id == server.id, ServerMetricsSample.status == "success")
                .order_by(ServerMetricsSample.collected_at.desc())
                .limit(config.consecutive_metric_samples)
            ).all()
            values = [getattr(sample, field) for sample in samples]
            active = (
                len(values) >= config.consecutive_metric_samples
                and all(value is not None and value >= threshold for value in values)
            )
            state = alert_state(database, server.id, f"metric:{alert_key}")
            latest = next((value for value in values if value is not None), None)
            detail = (
                f"{field.replace('_', ' ')} is {latest:.1f} {unit} (threshold {threshold:.1f} {unit})."
                if active else f"{field.replace('_', ' ')} returned below its configured threshold."
            )
            _transition(database, config, server, state, active, now, detail)

        probes = database.scalars(
            select(ServerProbe).where(ServerProbe.server_id == server.id)
        ).all()
        for probe in probes:
            state = alert_state(database, server.id, f"probe:{probe.id}")
            recent = database.scalars(
                select(ServerProbeHistory.status)
                .where(ServerProbeHistory.probe_id == probe.id)
                .order_by(ServerProbeHistory.checked_at.desc())
                .limit(config.failure_threshold)
            ).all()
            active = bool(
                probe.is_active
                and len(recent) >= config.failure_threshold
                and all(value == "failed" for value in recent)
            )
            detail = (
                f"Service check {probe.name} has failed {len(recent)} consecutive checks."
                if active else f"Service check {probe.name} is reachable again."
            )
            _transition(database, config, server, state, active, now, detail)

    sms_provider = database.get(SmsProviderSettings, 1)
    sms_alert = database.scalar(
        select(ServerSmsAlertConfig).where(ServerSmsAlertConfig.server_id == server.id)
    )
    evaluate_sms_alert(database, sms_provider, sms_alert, server, config, now)


def evaluate_server_alerts() -> None:
    """Send deduplicated outage and resource notifications respecting quiet windows."""
    now = utc_now()
    active_servers = (
        MonitoredServer.is_active.is_(True),
        MonitoredServer.is_archived.is_(False),
        MonitoredServer.is_setup_pending.is_(False),
    )
    with SessionLocal() as database:
        server_ids = database.scalars(
            select(MonitoredServer.id)
            .where(*active_servers)
            .order_by(MonitoredServer.id)
        ).all()
        for server_id in server_ids:
            try:
                server = database.scalar(
                    select(MonitoredServer)
                    .where(MonitoredServer.id == server_id, *active_servers)
                    .with_for_update(skip_locked=True)
                )
                if server is None:
                    database.commit()
                    continue
                _evaluate_server_alerts_for_server(database, server, now)
                database.commit()
            except Exception:
                database.rollback()
                logger.exception("Unable to evaluate notifications for server_id=%s", server_id)
