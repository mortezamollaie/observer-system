"""Claim and execute durable server command runs outside the API process."""

import logging
import time

from sqlalchemy import select

from app.db.models.commands import ServerCommandRun
from app.db.session import SessionLocal
from app.services.commands.run_execution import execute_server_command_run
from app.services.commands.run_state import mark_interrupted_command_runs
from app.services.project_pools.deployments import (
    claim_next_project_deployment,
    execute_project_deployment,
    recover_project_deployments,
)
from app.services.project_pools.environment_operations import (
    claim_next_environment_operation,
    recover_interrupted_environment_operations,
    run_environment_operation,
)
from app.workers.installer_tasks import (
    claim_next_installer_task,
    execute_installer_task,
    recover_interrupted_installer_tasks,
)

logger = logging.getLogger(__name__)
_POLL_INTERVAL_SECONDS = 0.5


def claim_next_command_run() -> tuple[int, int] | None:
    """Atomically claim the oldest queued run; SKIP LOCKED supports extra workers."""
    with SessionLocal.begin() as database:
        run = database.scalar(
            select(ServerCommandRun)
            .where(ServerCommandRun.status == "queued")
            .order_by(ServerCommandRun.started_at, ServerCommandRun.id)
            .with_for_update(skip_locked=True)
            .limit(1)
        )
        if run is None:
            return None
        run.status = "running"
        run.revision = (run.revision or 0) + 1
        return run.project_id, run.id


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    mark_interrupted_command_runs()
    recover_project_deployments()
    recover_interrupted_installer_tasks()
    recovered_environments = recover_interrupted_environment_operations()
    logger.info("Recovered interrupted development environment operations count=%s", recovered_environments)
    logger.info("Server command worker started")
    prefer_installer = False
    while True:
        try:
            if prefer_installer:
                installer_task_id = claim_next_installer_task()
                if installer_task_id is not None:
                    logger.info("Executing installer task_id=%s", installer_task_id)
                    execute_installer_task(installer_task_id)
                    prefer_installer = False
                    continue

            claimed_run = claim_next_command_run()
            if claimed_run is not None:
                project_id, run_id = claimed_run
                logger.info("Executing command run_id=%s project_id=%s", run_id, project_id)
                execute_server_command_run(project_id, run_id)
                prefer_installer = True
                continue

            installer_task_id = claim_next_installer_task()
            if installer_task_id is not None:
                logger.info("Executing installer task_id=%s", installer_task_id)
                execute_installer_task(installer_task_id)
                prefer_installer = False
                continue

            environment_id = claim_next_environment_operation()
            if environment_id is not None:
                logger.info("Executing project-pool environment operation environment_id=%s", environment_id)
                run_environment_operation(environment_id)
                continue

            deployment_id = claim_next_project_deployment()
            if deployment_id is not None:
                logger.info("Executing project deployment run_id=%s", deployment_id)
                execute_project_deployment(deployment_id)
                continue

            time.sleep(_POLL_INTERVAL_SECONDS)
        except Exception:
            logger.exception("Command worker iteration failed")
            time.sleep(2)


if __name__ == "__main__":
    main()
