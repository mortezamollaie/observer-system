"""Scheduled and on-demand SSH checks: connection, metrics, history and outage state."""

import logging
import socket
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta, timezone
from time import perf_counter
from typing import TypedDict

import paramiko
from sqlalchemy import select

from app.core.clock import utc_now
from app.core.config import get_settings
from app.core.crypto import decrypt_credential
from app.db.models.monitoring import MonitoringSettings
from app.db.models.servers import MonitoredServer, ServerCheckHistory, ServerMetricsSample, ServerOutage
from app.db.session import SessionLocal
from app.services.servers.containers import (
    container_sync_error,
    container_sync_is_due,
    sync_server_containers,
)
from app.services.servers.metrics import (
    METRICS_COMMAND,
    append_metrics_sample,
    parse_system_metrics,
    safe_metrics_error,
)
from app.services.servers.ssh import PinnedHostKeyPolicy, load_private_key, resolve_server_connection

logger = logging.getLogger(__name__)


class ServerCheckResult(TypedDict):
    id: int
    status: str
    error_message: str
    latency_ms: int | None
    checked_at: object
    host_key_fingerprint: str | None
    host_key_trusted: bool


def serialize_check(
    server: MonitoredServer,
    observed_fingerprint: str | None = None,
    host_key_trusted: bool | None = None,
) -> ServerCheckResult:
    fingerprint = observed_fingerprint or server.ssh_host_key_fingerprint or None
    return {
        "id": server.id,
        "status": server.last_ssh_status,
        "error_message": server.last_ssh_error,
        "latency_ms": server.last_ssh_latency_ms,
        "checked_at": server.last_ssh_checked_at,
        "host_key_fingerprint": fingerprint,
        "host_key_trusted": (
            host_key_trusted
            if host_key_trusted is not None
            else bool(server.ssh_host_key_fingerprint and server.ssh_host_key_fingerprint == fingerprint)
        ),
    }


def append_check_history(database, server: MonitoredServer) -> None:
    database.add(
        ServerCheckHistory(
            server_id=server.id,
            status=server.last_ssh_status,
            error_message=server.last_ssh_error,
            latency_ms=server.last_ssh_latency_ms,
            checked_at=server.last_ssh_checked_at or utc_now(),
        )
    )


def update_outage_state(database, server: MonitoredServer, checked_at) -> None:
    outage = database.scalar(
        select(ServerOutage)
        .where(ServerOutage.server_id == server.id, ServerOutage.resolved_at.is_(None))
        .order_by(ServerOutage.started_at.desc())
        .limit(1)
    )
    if server.last_ssh_status == "failed":
        if outage:
            outage.failure_count += 1
        else:
            database.add(ServerOutage(server_id=server.id, started_at=checked_at))
    elif outage:
        outage.resolved_at = checked_at


def safe_check_error(error: Exception) -> str:
    """Return actionable connection diagnostics without exposing library internals."""
    if isinstance(error, paramiko.AuthenticationException):
        return "SSH authentication failed. Verify the username and private key."
    if isinstance(error, paramiko.BadHostKeyException) or "host key does not match" in str(error).lower():
        return "SSH host key changed. Verify the new fingerprint out-of-band before updating trust."
    if "out-of-band verification" in str(error).lower():
        return "Verify this SSH host fingerprint through a trusted provider console before continuing."
    if isinstance(error, (TimeoutError, socket.timeout)):
        return "SSH connection timed out. Verify the address, port, firewall, and server availability."
    if isinstance(error, socket.gaierror):
        return "SSH hostname could not be resolved. Verify the server address and DNS."
    if isinstance(error, (ValueError, paramiko.SSHException)):
        return "SSH connection failed. Verify the private key format, server configuration, and host key."
    return "SSH connection failed. Check the server and SSH service logs for details."


def check_server_connection(
    server_id: int,
    collect_metrics: bool = True,
    require_host_key_pin: bool = False,
    sample_source: str = "scheduled",
    collect_containers: bool = False,
) -> ServerCheckResult:
    """Authenticate over SSH, optionally collect metrics, and persist the result."""
    with SessionLocal() as database:
        server = database.get(MonitoredServer, server_id)
        if not server:
            raise ValueError("Server not found")
        ssh_connection = resolve_server_connection(server)
        if not ssh_connection["encrypted_key"]:
            server.last_ssh_status = "failed"
            server.last_ssh_error = "SSH private key has not been configured"
            server.last_ssh_checked_at = utc_now()
            server.last_ssh_latency_ms = None
            update_outage_state(database, server, server.last_ssh_checked_at)
            append_check_history(database, server)
            if collect_metrics:
                append_metrics_sample(
                    database, server, server.last_ssh_checked_at, None, server.last_ssh_error, sample_source
                )
            if collect_containers:
                container_sync_error(server, "SSH credentials are not configured for this server.")
            database.commit()
            return serialize_check(server)

        client = paramiko.SSHClient()
        host_key_policy = PinnedHostKeyPolicy(
            server.ssh_host_key_fingerprint,
            require_initial_pin=(require_host_key_pin or not server.ssh_host_key_fingerprint),
        )
        client.set_missing_host_key_policy(host_key_policy)
        started = perf_counter()
        metrics = None
        metrics_error = "SSH connection failed before resource collection."
        try:
            private_key = load_private_key(decrypt_credential(str(ssh_connection["encrypted_key"])))
            client.connect(
                hostname=server.address,
                port=int(ssh_connection["port"]),
                username=str(ssh_connection["username"]),
                pkey=private_key,
                timeout=10,
                auth_timeout=10,
                banner_timeout=10,
                look_for_keys=False,
                allow_agent=False,
            )
            transport = client.get_transport()
            if not transport or not transport.is_active():
                raise RuntimeError("SSH transport did not become active")
            server.is_setup_pending = False
            if not server.ssh_host_key_fingerprint and host_key_policy.observed_fingerprint:
                server.ssh_host_key_fingerprint = host_key_policy.observed_fingerprint
                host_key_policy.host_key_trusted = True
            server.last_ssh_status = "success"
            server.last_ssh_error = ""
            server.last_ssh_latency_ms = round((perf_counter() - started) * 1000)
            if collect_metrics:
                try:
                    _, stdout, _ = client.exec_command(METRICS_COMMAND, timeout=15)
                    output = stdout.read().decode("utf-8", errors="replace")
                    metrics = parse_system_metrics(output)
                    previous_sample = database.scalar(
                        select(ServerMetricsSample)
                        .where(
                            ServerMetricsSample.server_id == server.id,
                            ServerMetricsSample.status == "success",
                        )
                        .order_by(ServerMetricsSample.collected_at.desc())
                        .limit(1)
                    )
                    if previous_sample:
                        if previous_sample.network_rx_total_bytes is not None and previous_sample.network_tx_total_bytes is not None:
                            elapsed = max((utc_now() - previous_sample.collected_at).total_seconds(), 1)
                            metrics["network_rx_bytes_per_second"] = max(
                                0, metrics["network_rx_total_bytes"] - previous_sample.network_rx_total_bytes
                            ) / elapsed
                            metrics["network_tx_bytes_per_second"] = max(
                                0, metrics["network_tx_total_bytes"] - previous_sample.network_tx_total_bytes
                            ) / elapsed
                    metrics_error = ""
                except Exception as error:
                    metrics_error = safe_metrics_error(error)
                    logger.warning("Resource collection failed for server_id=%s: %s", server.id, metrics_error)
            if collect_containers:
                sync_server_containers(database, server, client)
        except Exception as error:
            logger.warning("SSH connection check failed for server_id=%s: %s", server.id, error)
            server.last_ssh_status = "failed"
            server.last_ssh_error = safe_check_error(error)
            server.last_ssh_latency_ms = None
            if collect_containers:
                container_sync_error(server, safe_check_error(error))
        finally:
            client.close()
            server.last_ssh_checked_at = utc_now()
            update_outage_state(database, server, server.last_ssh_checked_at)
            append_check_history(database, server)
            if collect_metrics:
                append_metrics_sample(
                    database, server, server.last_ssh_checked_at, metrics, metrics_error, sample_source
                )
            database.commit()
            database.refresh(server)
        return serialize_check(server, host_key_policy.observed_fingerprint, host_key_policy.host_key_trusted)


def check_due_servers() -> int:
    """Run due SSH checks and sync containers every five minutes over the same session."""
    with SessionLocal() as database:
        now = utc_now()
        monitoring_settings = database.get(MonitoringSettings, 1)
        if monitoring_settings is None:
            monitoring_settings = MonitoringSettings(
                id=1,
                server_check_interval_minutes=get_settings().server_check_interval_minutes,
            )
            database.add(monitoring_settings)
            database.flush()
        last_check = monitoring_settings.last_server_check_at
        server_check_due = True
        if last_check:
            if last_check.tzinfo is None:
                last_check = last_check.replace(tzinfo=timezone.utc)
            now_minute = now.replace(second=0, microsecond=0)
            last_check_minute = last_check.replace(second=0, microsecond=0)
            server_check_due = now_minute - last_check_minute >= timedelta(
                minutes=monitoring_settings.server_check_interval_minutes
            )
        if server_check_due:
            monitoring_settings.last_server_check_at = now
            database.commit()
        servers = database.scalars(
            select(MonitoredServer).where(
                MonitoredServer.is_active.is_(True),
                MonitoredServer.is_archived.is_(False),
                MonitoredServer.is_setup_pending.is_(False),
            )
        ).all()
        checks = []
        for server in servers:
            sync_containers = container_sync_is_due(server, now)
            if server_check_due or sync_containers:
                checks.append((
                    server.id,
                    server.host_key_verification_pending or not server.ssh_host_key_fingerprint,
                    server_check_due,
                    sync_containers,
                ))

    def run_check(
        server_id: int,
        require_host_key_pin: bool,
        collect_metrics: bool,
        collect_containers: bool,
    ) -> None:
        try:
            check_server_connection(
                server_id,
                collect_metrics=collect_metrics,
                require_host_key_pin=require_host_key_pin,
                sample_source="scheduled",
                collect_containers=collect_containers,
            )
        except Exception:
            logger.exception("Scheduled server check failed unexpectedly for server_id=%s", server_id)
            raise

    if checks:
        with ThreadPoolExecutor(max_workers=min(10, len(checks))) as executor:
            futures = [executor.submit(run_check, *check) for check in checks]
            for future in futures:
                future.result()
    return len(checks)
