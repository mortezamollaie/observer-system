"""Create an Observer-managed host Nginx and Certbot route for a project port."""

import ipaddress
import shlex

from app.db.models.project_pools import ProjectPoolBuildFolder, ProjectPoolDomain
from app.db.models.servers import MonitoredServer
from app.services.project_pools.environment_nginx import (
    check_host_proxy,
    install_nginx_site,
    remove_nginx_site,
)
from app.services.project_pools.environment_remote import connect_environment_server, run_environment_script
from app.services.project_pools.project_runtime import detect_remote_project_ports


class ProjectDomainSetupError(RuntimeError):
    def __init__(self, message: str, log: str) -> None:
        super().__init__(message)
        self.log = log[-20000:]


def project_port_upstream(port_record: dict) -> str | None:
    """Resolve a verified project listener to a concrete host Nginx can connect to."""
    try:
        port = int(port_record.get("port", 0))
        address = ipaddress.ip_address(str(port_record.get("bind_address", "")))
    except (AttributeError, TypeError, ValueError):
        return None
    if not 1 <= port <= 65535 or str(port_record.get("protocol", "TCP")).upper() != "TCP":
        return None
    if address.is_loopback:
        return str(address)
    # Container records come only from Docker inspect on containers belonging to
    # this build folder. A wildcard publication also accepts host-local traffic.
    if port_record.get("source") != "container":
        return None
    if address.is_unspecified:
        return "127.0.0.1" if address.version == 4 else "::1"
    if address.is_multicast or address.is_link_local or getattr(address, "scope_id", None):
        return None
    return str(address)


def project_port_sort_key(port_record: dict) -> tuple:
    """Prefer local IPv4, then local IPv6, consistently in the UI and Nginx."""
    upstream = project_port_upstream(port_record)
    if upstream is None:
        return (2, 0, str(port_record.get("bind_address", "")))
    address = ipaddress.ip_address(upstream)
    return (0 if address.is_loopback else 1, address.version, str(address))


def configure_project_domain(
    server: MonitoredServer,
    folder: ProjectPoolBuildFolder,
    domain: ProjectPoolDomain,
    port: int,
) -> str:
    """Verify the project listener, install its safe Nginx site, and request HTTPS."""
    ports, warning = detect_remote_project_ports(server, folder)
    matching_port = next((item for item in sorted(ports, key=project_port_sort_key)
                          if item.get("port") == port and project_port_upstream(item)), None)
    if matching_port is None:
        detail = "The selected TCP port is no longer available for this project. Start the web service, publish its port in Docker Compose, and scan the ports again."
        if warning:
            detail += f" {warning}"
        raise ProjectDomainSetupError(detail, detail)

    client = None
    site_installed = False
    upstream_host = project_port_upstream(matching_port)
    log: list[str] = [f"Project port {port} is listening on {matching_port.get('bind_address')}; Nginx upstream is {upstream_host}:{port}."]
    try:
        client = connect_environment_server(server)
        check_host_proxy(client)
        log.append("Host Nginx and Certbot are available.")
        install_nginx_site(client, folder, domain.domain, port, owner_type="project", upstream_host=upstream_host)
        site_installed = True
        log.append("Nginx site created, nginx -t passed, and Nginx reloaded.")
        q = shlex.quote
        certbot_output = run_environment_script(client, f"""set -eu
if [ "$(id -u)" -eq 0 ]; then root() {{ "$@"; }}; else root() {{ sudo -n "$@"; }}; fi
root certbot --nginx --non-interactive --agree-tos --register-unsafely-without-email --redirect -d {q(domain.domain)}
""", timeout=600, merge_stderr=True)
        if certbot_output:
            log.append(certbot_output)
        log.append(f"HTTPS certificate setup completed for https://{domain.domain}.")
        return "\n".join(log)[-20000:]
    except Exception as error:
        message = str(error)[-1600:] or "Could not configure the Nginx route for this domain."
        if site_installed and client:
            try:
                remove_nginx_site(client, folder, domain.domain, owner_type="project")
                log.append("The project Nginx site was removed after the failed setup.")
            except Exception as cleanup_error:
                log.append(f"Could not remove the partial Nginx site: {str(cleanup_error)[-1000:]}")
        log.append(message)
        raise ProjectDomainSetupError(message, "\n".join(log)) from error
    finally:
        if client:
            client.close()


def remove_project_domain_route(
    server: MonitoredServer,
    folder: ProjectPoolBuildFolder,
    domain: ProjectPoolDomain,
) -> str:
    """Remove only the Nginx site carrying this project's Observer ownership marker."""
    client = None
    try:
        client = connect_environment_server(server)
        remove_nginx_site(client, folder, domain.domain, owner_type="project")
        return f"Removed the Observer-managed Nginx site for {domain.domain}."
    finally:
        if client:
            client.close()
