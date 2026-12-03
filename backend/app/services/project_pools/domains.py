"""DNS resolution checks that confirm a project pool domain points at its server."""

import logging
import socket
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.clock import utc_now
from app.db.models.project_pools import ProjectPoolDomain
from app.db.session import SessionLocal

logger = logging.getLogger(__name__)


DOMAIN_CHECK_INTERVAL = timedelta(minutes=30)


def resolve_host_addresses(host: str) -> list[str]:
    results = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    addresses = {result[4][0].split("%", 1)[0] for result in results}
    return sorted(addresses)


def check_domain_binding(domain: ProjectPoolDomain, database: Session) -> ProjectPoolDomain:
    checked_at = utc_now()
    observed_ips: list[str] = []
    status = "unchecked"
    error = ""

    try:
        observed_ips = resolve_host_addresses(domain.domain)
    except (OSError, UnicodeError):
        status = "dns_error"
        error = "The domain could not be resolved. Check its DNS records and try again."

    if status != "dns_error":
        if domain.server is None:
            status = "server_unavailable"
            error = "The selected server is no longer available. Choose a server and check again."
        else:
            try:
                target_ips = resolve_host_addresses(domain.server.address)
            except (OSError, UnicodeError):
                status = "server_unavailable"
                error = "The selected server address could not be resolved. Check its address and try again."
            else:
                status = "bound" if set(observed_ips).intersection(target_ips) else "not_bound"

    domain.binding_status = status
    domain.observed_ips = observed_ips
    domain.binding_error = error
    domain.binding_checked_at = checked_at
    database.commit()
    database.refresh(domain)
    return domain


def check_due_domain_bindings() -> int:
    now = utc_now()
    completed = 0
    with SessionLocal() as database:
        due_ids = database.scalars(
            select(ProjectPoolDomain.id)
            .where(
                (ProjectPoolDomain.binding_checked_at.is_(None))
                | (ProjectPoolDomain.binding_checked_at <= now - DOMAIN_CHECK_INTERVAL),
            )
            .order_by(ProjectPoolDomain.id)
        ).all()
        for domain_id in due_ids:
            try:
                domain = database.get(ProjectPoolDomain, domain_id)
                if domain is not None:
                    check_domain_binding(domain, database)
                    completed += 1
            except Exception:
                database.rollback()
                logger.exception("Could not check DNS binding for project-pool domain %s", domain_id)
    return completed
