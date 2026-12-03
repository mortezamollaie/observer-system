"""TCP, HTTP and HTTPS service probes and their scheduling."""

import http.client
import ipaddress
import logging
import re
import socket
import ssl
from datetime import timedelta
from time import perf_counter
from urllib.parse import urlsplit

from sqlalchemy import select

from app.core.clock import utc_now
from app.db.models.servers import MonitoredServer, ServerProbe, ServerProbeHistory
from app.db.session import SessionLocal

logger = logging.getLogger(__name__)


_SERVICE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.-]{0,159}$")


def serialize_probe(probe: ServerProbe, database) -> dict:
    recent = database.scalars(
        select(ServerProbeHistory)
        .where(ServerProbeHistory.probe_id == probe.id)
        .order_by(ServerProbeHistory.checked_at.desc())
        .limit(20)
    ).all()
    return {
        "id": probe.id,
        "server_id": probe.server_id,
        "name": probe.name,
        "kind": probe.kind,
        "port": probe.port,
        "path": probe.path,
        "expected_status": probe.expected_status,
        "interval_minutes": probe.interval_minutes,
        "is_active": probe.is_active,
        "last_checked_at": probe.last_checked_at,
        "last_status": probe.last_status,
        "history": [
            {
                "status": item.status,
                "latency_ms": item.latency_ms,
                "error_message": item.error_message,
                "checked_at": item.checked_at,
            }
            for item in recent
        ],
    }


def probe_tls_context(address: str) -> ssl.SSLContext:
    """Verify the certificate chain, and its hostname only when the server is registered by name.

    Managed servers are registered by IP, and certificates rarely list an IP, so a
    hostname check would fail every HTTPS probe even when the service is healthy.
    """
    context = ssl.create_default_context()
    try:
        ipaddress.ip_address(address)
    except ValueError:
        return context
    context.check_hostname = False
    return context


def check_server_probe(probe_id: int) -> dict | None:
    with SessionLocal() as database:
        probe = database.get(ServerProbe, probe_id)
        if not probe or not probe.is_active:
            return None
        server = database.get(MonitoredServer, probe.server_id)
        if not server or server.is_archived or not server.is_active:
            return None
        started = perf_counter()
        status = "failed"
        error_message = ""
        connection = None
        try:
            if probe.kind == "tcp":
                connection = socket.create_connection((server.address, probe.port), timeout=5)
            else:
                client = http.client.HTTPSConnection(
                    server.address, probe.port, timeout=5, context=probe_tls_context(server.address)
                ) if probe.kind == "https" else http.client.HTTPConnection(server.address, probe.port, timeout=5)
                connection = client
                client.request("GET", probe.path, headers={"User-Agent": "Observer-Health-Check/1.0"})
                response = client.getresponse()
                if response.status != probe.expected_status:
                    error_message = f"Expected HTTP {probe.expected_status}; received {response.status}."
                else:
                    status = "success"
                response.read(8192)
            if probe.kind == "tcp":
                status = "success"
        except (OSError, TimeoutError, http.client.HTTPException, ssl.SSLError) as error:
            error_message = "The service did not respond within the configured check timeout."
            logger.info("Server probe %s failed: %s", probe.id, error)
        finally:
            if connection:
                connection.close()
        result = ServerProbeHistory(
            probe_id=probe.id,
            status=status,
            latency_ms=round((perf_counter() - started) * 1000),
            error_message=error_message,
            checked_at=utc_now(),
        )
        probe.last_status = status
        probe.last_checked_at = result.checked_at
        database.add(result)
        database.commit()
        return {"status": status, "latency_ms": result.latency_ms, "checked_at": result.checked_at}


def check_due_server_probes() -> None:
    now = utc_now()
    with SessionLocal() as database:
        probe_ids = database.scalars(
            select(ServerProbe.id).where(
                ServerProbe.is_active.is_(True),
                (ServerProbe.last_checked_at.is_(None))
                | (ServerProbe.last_checked_at <= now),
            )
        ).all()
        due = []
        for probe_id in probe_ids:
            probe = database.get(ServerProbe, probe_id)
            if not probe.last_checked_at or now - probe.last_checked_at >= timedelta(minutes=probe.interval_minutes):
                due.append(probe_id)
    for probe_id in due:
        check_server_probe(probe_id)


def valid_probe_name(name: str) -> bool:
    return bool(_SERVICE_NAME.fullmatch(name.strip()))


def safe_probe_path(path: str) -> bool:
    parsed = urlsplit(path)
    return path.startswith("/") and not parsed.scheme and not parsed.netloc and not any(ord(char) < 32 for char in path)
