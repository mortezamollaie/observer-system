"""Connection history and resource metrics for a server."""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db
from app.core.clock import utc_now
from app.db.models.servers import MonitoredServer, ServerCheckHistory, ServerMetricsSample, ServerOutage
from app.db.models.users import User
from app.services.access.servers import require_server_access

router = APIRouter(prefix="/api/v1/servers", tags=["servers"])


@router.get("/{server_id}/history")
def server_check_history(
    server_id: int,
    hours: int = Query(default=168, ge=24, le=720),
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    server = database.get(MonitoredServer, server_id)
    if not server:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")
    require_server_access(user, server, database=database)

    window_end = utc_now()
    window_start = window_end - timedelta(hours=hours)
    events = database.scalars(
        select(ServerCheckHistory)
        .where(
            ServerCheckHistory.server_id == server_id,
            ServerCheckHistory.checked_at >= window_start,
        )
        .order_by(ServerCheckHistory.checked_at.asc())
    ).all()
    outages = database.scalars(
        select(ServerOutage).where(
            ServerOutage.server_id == server_id,
            ServerOutage.started_at <= window_end,
            (ServerOutage.resolved_at.is_(None) | (ServerOutage.resolved_at >= window_start)),
        ).order_by(ServerOutage.started_at.desc())
    ).all()

    bucket_count = 48 if hours <= 24 else 84 if hours <= 168 else 120
    buckets = [
        {
            "status": "unknown", "checks": 0, "successes": 0, "failures": 0,
            "latency_total_ms": 0, "latency_samples": 0, "average_latency_ms": None,
        }
        for _ in range(bucket_count)
    ]
    for event in events:
        elapsed_seconds = max(0, (event.checked_at - window_start).total_seconds())
        index = min(int(elapsed_seconds / (hours * 3600) * bucket_count), bucket_count - 1)
        bucket = buckets[index]
        bucket["checks"] += 1
        if event.status == "success":
            bucket["successes"] += 1
        else:
            bucket["failures"] += 1
        if event.status == "success" and event.latency_ms is not None:
            bucket["latency_total_ms"] += event.latency_ms
            bucket["latency_samples"] += 1

    for bucket in buckets:
        if bucket["checks"]:
            bucket["status"] = (
                "mixed" if bucket["successes"] and bucket["failures"]
                else "success" if bucket["successes"]
                else "failed"
            )
        bucket["average_latency_ms"] = (
            round(bucket["latency_total_ms"] / bucket["latency_samples"])
            if bucket["latency_samples"] else None
        )
        del bucket["latency_total_ms"]
        del bucket["latency_samples"]

    bucket_duration = timedelta(hours=hours / bucket_count)
    for index, bucket in enumerate(buckets):
        bucket["started_at"] = window_start + bucket_duration * index
        bucket["ended_at"] = window_start + bucket_duration * (index + 1)

    success_count = sum(event.status == "success" for event in events)
    latencies = [event.latency_ms for event in events if event.status == "success" and event.latency_ms is not None]
    recent_events = [
        {
            "status": event.status,
            "error_message": event.error_message,
            "latency_ms": event.latency_ms,
            "checked_at": event.checked_at,
        }
        for event in reversed(events[-20:])
    ]
    return {
        "server_id": server_id,
        "hours": hours,
        "window_start": window_start,
        "window_end": window_end,
        "total_checks": len(events),
        "success_count": success_count,
        "failure_count": len(events) - success_count,
        "availability_percent": round(success_count / len(events) * 100, 2) if events else None,
        "average_latency_ms": round(sum(latencies) / len(latencies)) if latencies else None,
        "timeline": buckets,
        "recent_events": recent_events,
        "outages": [
            {
                "started_at": outage.started_at,
                "resolved_at": outage.resolved_at,
                "duration_seconds": max(0, int(((outage.resolved_at or window_end) - outage.started_at).total_seconds())),
                "ongoing": outage.resolved_at is None,
                "failed_checks": outage.failure_count,
            }
            for outage in outages
        ],
    }


@router.get("/{server_id}/metrics")
def server_metrics_history(
    server_id: int,
    hours: int = Query(default=168, ge=24, le=168),
    sample_page: int = Query(default=1, ge=1),
    sample_page_size: int = Query(default=20, ge=1, le=20),
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    server = database.get(MonitoredServer, server_id)
    if not server:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Server not found")
    require_server_access(user, server, database=database)

    window_end = utc_now()
    window_start = window_end - timedelta(hours=hours)
    samples = database.scalars(
        select(ServerMetricsSample)
        .where(
            ServerMetricsSample.server_id == server_id,
            ServerMetricsSample.collected_at >= window_start,
        )
        .order_by(ServerMetricsSample.collected_at.asc())
    ).all()
    latest_sample = database.scalar(
        select(ServerMetricsSample)
        .where(ServerMetricsSample.server_id == server_id)
        .order_by(ServerMetricsSample.collected_at.desc())
        .limit(1)
    )
    latest_successful_sample = database.scalar(
        select(ServerMetricsSample)
        .where(
            ServerMetricsSample.server_id == server_id,
            ServerMetricsSample.status == "success",
        )
        .order_by(ServerMetricsSample.collected_at.desc())
        .limit(1)
    )
    sample_count = database.scalar(
        select(func.count(ServerMetricsSample.id)).where(
            ServerMetricsSample.server_id == server_id,
            ServerMetricsSample.collected_at >= window_start,
        )
    ) or 0
    sample_pages = (sample_count + sample_page_size - 1) // sample_page_size
    effective_sample_page = min(sample_page, max(sample_pages, 1))
    page_samples = database.scalars(
        select(ServerMetricsSample)
        .where(
            ServerMetricsSample.server_id == server_id,
            ServerMetricsSample.collected_at >= window_start,
        )
        .order_by(ServerMetricsSample.collected_at.desc())
        .offset((effective_sample_page - 1) * sample_page_size)
        .limit(sample_page_size)
    ).all()

    metric_fields = (
        "cpu_percent", "memory_percent", "disk_percent", "load_1m",
        "network_rx_bytes_per_second", "network_tx_bytes_per_second",
        "load_5m", "load_15m",
    )
    bucket_count = 48 if hours <= 24 else 84 if hours <= 168 else 120
    buckets = [
        {
            "status": "unknown", "samples": 0, "successes": 0, "failures": 0,
            **{f"{field}_total": 0.0 for field in metric_fields},
            **{f"{field}_count": 0 for field in metric_fields},
        }
        for _ in range(bucket_count)
    ]
    for sample in samples:
        elapsed_seconds = max(0, (sample.collected_at - window_start).total_seconds())
        index = min(int(elapsed_seconds / (hours * 3600) * bucket_count), bucket_count - 1)
        bucket = buckets[index]
        bucket["samples"] += 1
        if sample.status == "success":
            bucket["successes"] += 1
            for field in metric_fields:
                value = getattr(sample, field)
                if value is not None:
                    bucket[f"{field}_total"] += value
                    bucket[f"{field}_count"] += 1
        else:
            bucket["failures"] += 1

    for bucket in buckets:
        if bucket["samples"]:
            bucket["status"] = (
                "mixed" if bucket["successes"] and bucket["failures"]
                else "success" if bucket["successes"]
                else "failed"
            )
        for field in metric_fields:
            count_key = f"{field}_count"
            total_key = f"{field}_total"
            bucket[field] = round(bucket[total_key] / bucket[count_key], 2) if bucket[count_key] else None
            del bucket[count_key]
            del bucket[total_key]

    bucket_duration = timedelta(hours=hours / bucket_count)
    for index, bucket in enumerate(buckets):
        bucket["started_at"] = window_start + bucket_duration * index
        bucket["ended_at"] = window_start + bucket_duration * (index + 1)

    def serialize_sample(sample: ServerMetricsSample) -> dict:
        return {
            "status": sample.status,
            "error_message": sample.error_message,
            "cpu_percent": sample.cpu_percent,
            "memory_used_bytes": sample.memory_used_bytes,
            "memory_total_bytes": sample.memory_total_bytes,
            "memory_percent": sample.memory_percent,
            "disk_used_bytes": sample.disk_used_bytes,
            "disk_total_bytes": sample.disk_total_bytes,
            "disk_percent": sample.disk_percent,
            "load_1m": sample.load_1m,
            "load_5m": sample.load_5m,
            "load_15m": sample.load_15m,
            "network_rx_bytes_per_second": sample.network_rx_bytes_per_second,
            "network_tx_bytes_per_second": sample.network_tx_bytes_per_second,
            "network_rx_total_bytes": sample.network_rx_total_bytes,
            "network_tx_total_bytes": sample.network_tx_total_bytes,
            "collected_at": sample.collected_at,
        }

    return {
        "server_id": server_id,
        "hours": hours,
        "interval_minutes": server.ssh_check_interval_minutes,
        "window_start": window_start,
        "window_end": window_end,
        "total_samples": len(samples),
        "failed_samples": sum(sample.status != "success" for sample in samples),
        "latest_sample": serialize_sample(latest_sample) if latest_sample else None,
        "latest_successful_sample": serialize_sample(latest_successful_sample) if latest_successful_sample else None,
        "timeline": buckets,
        "chart_points": [
            [
                int(sample.collected_at.timestamp()),
                sample.cpu_percent,
                sample.memory_percent,
                sample.disk_percent,
                1 if sample.status == "success" else 0,
            ]
            for sample in samples
        ],
        "recent_samples": [serialize_sample(sample) for sample in reversed(samples[-20:])],
        "samples": [serialize_sample(sample) for sample in page_samples],
        "sample_count": sample_count,
        "sample_page": effective_sample_page,
        "sample_page_size": sample_page_size,
        "sample_pages": sample_pages,
    }
