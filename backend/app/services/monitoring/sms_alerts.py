"""SMS alerts for sustained CPU, memory and disk usage."""

import logging
from datetime import datetime, timedelta

from sqlalchemy import select

from app.core.crypto import decrypt_credential
from app.db.models.monitoring import (
    ServerOutageNotificationState,
    ServerSmsAlertConfig,
    SmsDeliveryLog,
    SmsProviderSettings,
)
from app.db.models.servers import MonitoredServer, ServerMetricsSample
from app.services.monitoring.alert_rules import alert_state, alerts_suppressed, as_utc, maintenance_active
from app.services.monitoring.sms_providers import build_pattern_parameters
from app.services.monitoring.sms_providers import send_pattern as send_sms_pattern

logger = logging.getLogger(__name__)


_SMS_METRIC_RULES = {
    "cpu": ("cpu_percent", "cpu_threshold", "CPU"),
    "memory": ("memory_percent", "memory_threshold", "RAM"),
    "disk": ("disk_percent", "disk_threshold", "Disk"),
}


_SMS_REQUIRED_CONSECUTIVE_SAMPLES = 5


_SMS_COOLDOWN = timedelta(minutes=60)


# A failed send keeps only this much of the reserved cooldown, so a provider outage
# delays the alert by minutes instead of silencing it for the full hour.
_SMS_RETRY_DELAY = timedelta(minutes=5)


def _deliver_sms(
    database,
    provider: SmsProviderSettings,
    alert: ServerSmsAlertConfig,
    server: MonitoredServer,
    metric_name: str,
    item_name: str,
    value_text: str,
    current_value: float,
    threshold: float,
    included_values: str,
) -> bool:
    mobile = ""
    try:
        api_key = decrypt_credential(provider.api_key_encrypted)
        mobile = decrypt_credential(alert.recipient_mobile_encrypted)
        send_result = send_sms_pattern(
            provider.provider,
            api_key,
            mobile,
            int(provider.template_id),
            build_pattern_parameters(
                provider.server_parameter_name,
                provider.item_parameter_name,
                provider.value_parameter_name,
                server.name,
                item_name,
                value_text,
            ),
        )
        accepted = send_result.accepted
        provider_response = send_result.response
    except Exception as error:
        logger.warning("Unable to deliver SMS alert for server_id=%s (%s)", server.id, type(error).__name__)
        accepted = False
        provider_response = f"No provider response received ({type(error).__name__})."
        detail = f"Request failed ({type(error).__name__})."
    else:
        detail = "Accepted by SMS provider." if accepted else "SMS provider rejected the request."
    detail = f"{detail} Included: {included_values}"

    database.add(SmsDeliveryLog(
        server_id=server.id,
        server_name=server.name,
        provider=provider.provider,
        message_type="threshold",
        metric=metric_name,
        current_value=current_value,
        threshold_value=threshold,
        recipient_last4=mobile[-4:] if mobile else "",
        status="accepted" if accepted else "failed",
        detail=detail,
        provider_response=provider_response,
    ))
    return accepted


def evaluate_sms_alert(database, provider, alert, server, policy, now: datetime) -> None:
    if not alert:
        return
    if not alert.enabled:
        states = database.scalars(
            select(ServerOutageNotificationState).where(
                ServerOutageNotificationState.server_id == server.id,
                ServerOutageNotificationState.alert_key.in_(
                    tuple(f"sms:metric:{metric}" for metric in _SMS_METRIC_RULES)
                ),
            )
        ).all()
        for state in states:
            state.active = False
            state.consecutive_count = 0
        return
    samples = database.scalars(
        select(ServerMetricsSample)
        .where(
            ServerMetricsSample.server_id == server.id,
            ServerMetricsSample.source == "scheduled",
        )
        .order_by(ServerMetricsSample.collected_at.desc())
        .limit(_SMS_REQUIRED_CONSECUTIVE_SAMPLES)
    ).all()
    if not samples:
        return
    sample = samples[0]
    ready_metrics = []
    for metric_name, (sample_field, threshold_field, item_name) in _SMS_METRIC_RULES.items():
        threshold = getattr(alert, threshold_field)
        state_key = f"sms:metric:{metric_name}"
        if threshold is None:
            existing_state = database.scalar(
                select(ServerOutageNotificationState).where(
                    ServerOutageNotificationState.server_id == server.id,
                    ServerOutageNotificationState.alert_key == state_key,
                )
            )
            if existing_state:
                existing_state.active = False
                existing_state.consecutive_count = 0
            continue
        state = alert_state(database, server.id, state_key)
        if sample.status != "success":
            state.consecutive_count = 0
            continue
        current_value = getattr(sample, sample_field)
        if current_value is None:
            state.consecutive_count = 0
            continue
        if current_value < threshold:
            state.active = False
            state.consecutive_count = 0
            continue

        consecutive_count = 0
        for candidate in samples:
            candidate_value = getattr(candidate, sample_field)
            if (
                candidate.status != "success"
                or candidate_value is None
                or candidate_value < threshold
            ):
                break
            consecutive_count += 1
        state.consecutive_count = consecutive_count
        if state.active:
            continue
        if consecutive_count < _SMS_REQUIRED_CONSECUTIVE_SAMPLES:
            continue
        ready_metrics.append({
            "state": state,
            "metric_name": metric_name,
            "item_name": item_name,
            "current_value": float(current_value),
            "threshold": float(threshold),
        })

    if not ready_metrics:
        return

    if (
        not provider
        or not provider.api_key_encrypted
        or not provider.template_id
        or not alert.recipient_mobile_encrypted
    ):
        return

    server_state = alert_state(database, server.id, "sms:server")
    if server_state.last_notified_at is None:
        # Preserve the previous per-metric cooldown when upgrading to the per-server limit.
        previous_states = database.scalars(
            select(ServerOutageNotificationState).where(
                ServerOutageNotificationState.server_id == server.id,
                ServerOutageNotificationState.alert_key.in_(
                    tuple(f"sms:metric:{metric}" for metric in _SMS_METRIC_RULES)
                ),
            )
        ).all()
        previous_sends = [state.last_notified_at for state in previous_states if state.last_notified_at]
        if previous_sends:
            server_state.last_notified_at = max(previous_sends, key=as_utc)

    if (
        server_state.last_notified_at
        and now - as_utc(server_state.last_notified_at) < _SMS_COOLDOWN
    ):
        return

    suppressed = (
        alerts_suppressed(database, policy, server.id, now)
        if policy
        else maintenance_active(database, server.id, now)
    )
    if suppressed:
        return

    primary_metric = max(
        ready_metrics,
        key=lambda metric: metric["current_value"] - metric["threshold"],
    )
    item_names = " + ".join(metric["item_name"] for metric in ready_metrics)
    value_text = ", ".join(
        f"{metric['item_name']} {metric['current_value']:.1f}%"
        for metric in ready_metrics
    )
    included_values = ", ".join(
        f"{metric['item_name']} {metric['current_value']:.1f}% (threshold {metric['threshold']:.1f}%)"
        for metric in ready_metrics
    )

    # Reserve the server-wide cooldown before contacting SMS.ir. This also prevents
    # duplicate sends if multiple worker processes evaluate the same server at once.
    server_state.last_notified_at = now
    database.commit()

    accepted = _deliver_sms(
        database,
        provider,
        alert,
        server,
        "+".join(metric["item_name"] for metric in ready_metrics),
        item_names,
        value_text,
        primary_metric["current_value"],
        primary_metric["threshold"],
        included_values,
    )
    if not accepted:
        server_state.last_notified_at = now - _SMS_COOLDOWN + _SMS_RETRY_DELAY
    if accepted:
        for metric in ready_metrics:
            metric["state"].active = True
            metric["state"].last_notified_at = now
