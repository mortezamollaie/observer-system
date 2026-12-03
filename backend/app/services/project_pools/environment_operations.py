"""Queue of environment operations claimed and run by the command worker."""

from sqlalchemy import select

from app.core.clock import utc_now
from app.db.models.project_pools import ProjectPoolEnvironment
from app.db.session import SessionLocal
from app.services.project_pools.environment_provisioning import delete_environment_resources, provision_environment
from app.services.project_pools.environment_remote import add_event

TRANSIENT_STATES = ("preparing", "building", "starting", "seeding", "deleting")


def claim_next_environment_operation():
    with SessionLocal.begin() as database:
        environment = database.scalar(
            select(ProjectPoolEnvironment)
            .where(ProjectPoolEnvironment.status.in_(["queued", "cleanup_queued"]))
            .order_by(ProjectPoolEnvironment.created_at, ProjectPoolEnvironment.id)
            .with_for_update(skip_locked=True).limit(1)
        )
        if not environment:
            environment = database.scalar(
                select(ProjectPoolEnvironment)
                .where(ProjectPoolEnvironment.status == "ready", ProjectPoolEnvironment.expires_at <= utc_now())
                .order_by(ProjectPoolEnvironment.expires_at, ProjectPoolEnvironment.id)
                .with_for_update(skip_locked=True).limit(1)
            )
            if environment:
                environment.operation = "delete"
                add_event(database, environment, "ttl", "cleanup_queued", "Environment lifetime expired; cleanup was queued.")
        if not environment:
            return None
        environment.status = "deleting" if environment.operation == "delete" else "preparing"
        return environment.id


def run_environment_operation(environment_id):
    with SessionLocal() as database:
        environment = database.get(ProjectPoolEnvironment, environment_id)
        operation = environment.operation if environment else ""
    if operation == "delete":
        delete_environment_resources(environment_id)
    else:
        provision_environment(environment_id)


def recover_interrupted_environment_operations():
    count = 0
    with SessionLocal.begin() as database:
        rows = database.scalars(
            select(ProjectPoolEnvironment).where(ProjectPoolEnvironment.status.in_(TRANSIENT_STATES))
        ).all()
        for environment in rows:
            environment.status = "cleanup_queued" if environment.operation == "delete" else "queued"
            environment.last_error = "The worker stopped during this operation; it will be reconciled again."
            add_event(database, environment, "recovery", environment.status, environment.last_error)
            count += 1
    return count
