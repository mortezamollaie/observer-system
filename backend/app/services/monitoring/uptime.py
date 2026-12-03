"""Concurrent HTTP checks and short history retention for Uptime monitors."""

import asyncio
import ipaddress
import logging
import time
from collections.abc import Sequence
from datetime import datetime, timezone
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException, status
from sqlalchemy import delete, select

from app.db.models.monitoring import UptimeCheck, UptimeMonitor
from app.db.session import SessionLocal

logger = logging.getLogger(__name__)


CHECK_INTERVAL_MINUTES = 2


CHECK_TIMEOUT_SECONDS = 10


MAX_HISTORY_PER_MONITOR = 40


def normalize_monitor_url(value: str) -> str:
    """Validate an HTTP endpoint and reject local metadata/loopback targets."""
    candidate = value.strip()
    if not candidate or any(character.isspace() for character in candidate):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Enter a valid HTTP or HTTPS URL")

    parsed = urlsplit(candidate)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.hostname:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Enter a valid HTTP or HTTPS URL")
    if parsed.username is not None or parsed.password is not None or parsed.fragment:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Credentials and URL fragments are not supported")
    try:
        port = parsed.port
    except ValueError:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="The URL port is invalid") from None
    if port == 0:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="The URL port is invalid")

    hostname = parsed.hostname.rstrip(".").lower()
    if hostname == "localhost" or hostname.endswith(".localhost") or hostname == "metadata.google.internal":
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Local and metadata endpoints cannot be monitored")
    try:
        address = ipaddress.ip_address(hostname)
    except ValueError:
        address = None
    if address is not None:
        address = address.ipv4_mapped if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped else address
        if address.is_loopback or address.is_link_local or address.is_multicast or address.is_unspecified:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Local and metadata endpoints cannot be monitored")

    return candidate


async def _read_response_status(client: httpx.AsyncClient, url: str) -> int:
    # Streaming avoids downloading an endpoint's full response body just to check
    # its HTTP status. Redirects are disabled so a configured target stays fixed.
    async with client.stream("GET", url) as response:
        return response.status_code


async def _perform_check(client: httpx.AsyncClient, monitor_id: int, url: str) -> dict:
    started = time.perf_counter()
    checked_at = datetime.now(timezone.utc)
    status_code: int | None = None
    error_message = ""
    try:
        status_code = await asyncio.wait_for(
            _read_response_status(client, url),
            timeout=CHECK_TIMEOUT_SECONDS,
        )
        # Any 2xx or 3xx answer means the site responded; redirects are reported, not followed.
        result_status = "up" if 200 <= status_code < 400 else "http_error"
        if result_status != "up":
            error_message = f"HTTP {status_code}"
    except (httpx.TimeoutException, asyncio.TimeoutError):
        result_status = "timeout"
        error_message = f"Request timed out after {CHECK_TIMEOUT_SECONDS} seconds"
    except httpx.RequestError:
        result_status = "error"
        error_message = "Connection failed"
    except Exception as error:
        logger.exception("Unexpected error while checking uptime monitor %s", monitor_id)
        result_status = "error"
        error_message = f"Unexpected {type(error).__name__} error"

    return {
        "monitor_id": monitor_id,
        "status": result_status,
        "status_code": status_code,
        "latency_ms": round((time.perf_counter() - started) * 1000, 2),
        "error_message": error_message,
        "checked_at": checked_at,
    }


def _save_checks(results: Sequence[dict]) -> int:
    if not results:
        return 0

    with SessionLocal() as database:
        monitor_ids = {result["monitor_id"] for result in results}
        existing_ids = set(database.scalars(select(UptimeMonitor.id).where(UptimeMonitor.id.in_(monitor_ids))).all())
        saved_ids: set[int] = set()
        saved_count = 0
        for result in results:
            monitor_id = result["monitor_id"]
            if monitor_id not in existing_ids:
                continue
            database.add(UptimeCheck(**result))
            database.flush()
            saved_ids.add(monitor_id)
            saved_count += 1

        for monitor_id in saved_ids:
            old_ids = database.scalars(
                select(UptimeCheck.id)
                .where(UptimeCheck.monitor_id == monitor_id)
                .order_by(UptimeCheck.checked_at.desc(), UptimeCheck.id.desc())
                .offset(MAX_HISTORY_PER_MONITOR)
            ).all()
            if old_ids:
                database.execute(delete(UptimeCheck).where(UptimeCheck.id.in_(old_ids)))

        database.commit()
        return saved_count


async def check_monitor_snapshots(monitors: Sequence[tuple[int, str]]) -> int:
    """Check all supplied monitors concurrently, then persist their results."""
    if not monitors:
        return 0

    connection_limit = max(1, len(monitors))
    limits = httpx.Limits(
        max_connections=connection_limit,
        max_keepalive_connections=connection_limit,
    )
    timeout = httpx.Timeout(CHECK_TIMEOUT_SECONDS)
    async with httpx.AsyncClient(timeout=timeout, limits=limits, follow_redirects=False) as client:
        results = await asyncio.gather(
            *(_perform_check(client, monitor_id, url) for monitor_id, url in monitors)
        )
    return _save_checks(results)


async def check_uptime_monitor(monitor_id: int) -> int:
    """Run the initial check for a newly-created monitor in the API background."""
    with SessionLocal() as database:
        monitor = database.get(UptimeMonitor, monitor_id)
        snapshot = (monitor.id, monitor.url) if monitor else None
    return await check_monitor_snapshots([snapshot] if snapshot else [])


def check_due_uptime_monitors() -> int:
    """Synchronous worker entry point for the two-minute async check batch."""
    with SessionLocal() as database:
        monitors = database.execute(
            select(UptimeMonitor.id, UptimeMonitor.url).order_by(UptimeMonitor.id.asc())
        ).all()
        snapshots = [(monitor_id, url) for monitor_id, url in monitors]
    if not snapshots:
        return 0
    return asyncio.run(check_monitor_snapshots(snapshots))
