"""Scheduler process for periodic jobs: checks, alerts, probes, uptime, retention, backups and cleanups."""

from collections.abc import Callable

from apscheduler.schedulers.blocking import BlockingScheduler

from app.core.clock import utc_now
from app.services.backups.bucket_sync import check_project_alerts, sync_all_active_buckets
from app.services.backups.container_backups import (
    recover_interrupted_container_backups,
    run_one_container_backup_job,
)
from app.services.monitoring.server_alerts import evaluate_server_alerts
from app.services.monitoring.uptime import CHECK_INTERVAL_MINUTES, check_due_uptime_monitors
from app.services.monitoring.worker_jobs import run_tracked_job
from app.services.project_pools.build_cleanup import cleanup_expired_project_pool_build_folders
from app.services.project_pools.domains import check_due_domain_bindings
from app.services.servers.checks import check_due_servers
from app.services.servers.probes import check_due_server_probes
from app.services.servers.retention import (
    prune_server_check_history,
    prune_server_log_history,
    prune_server_metrics_samples,
)


def main() -> None:
    recover_interrupted_container_backups()
    scheduler = BlockingScheduler(timezone="UTC")
    started_at = utc_now()

    def schedule(job_id: str, task: Callable[[], object], **interval: int) -> None:
        # The first run happens inside the scheduler so a failing job is logged and
        # retried on its next interval instead of stopping the worker process.
        # misfire_grace_time=None keeps startup runs that wait for a free executor thread.
        scheduler.add_job(
            run_tracked_job,
            "interval",
            args=(job_id, task),
            id=job_id,
            next_run_time=started_at,
            max_instances=1,
            coalesce=True,
            misfire_grace_time=None,
            replace_existing=True,
            **interval,
        )

    schedule("server-ssh-check", check_due_servers, minutes=1)
    schedule("server-service-probes", check_due_server_probes, minutes=1)
    schedule("uptime-checks", check_due_uptime_monitors, minutes=CHECK_INTERVAL_MINUTES)
    schedule("server-alerts", evaluate_server_alerts, minutes=1)
    schedule("domain-dns-binding", check_due_domain_bindings, minutes=30)
    schedule("project-pool-build-folder-cleanup", cleanup_expired_project_pool_build_folders, minutes=1)
    schedule("server-history-retention", prune_server_check_history, days=1)
    schedule("server-log-retention", prune_server_log_history, hours=1)
    schedule("server-metrics-retention", prune_server_metrics_samples, hours=1)
    schedule("container-database-backups", run_one_container_backup_job, seconds=5)
    schedule("backup-sync", sync_all_active_buckets, minutes=15)
    schedule("backup-alerts", check_project_alerts, minutes=5)
    scheduler.start()


if __name__ == "__main__":
    main()
