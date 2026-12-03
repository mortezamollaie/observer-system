"""Provisioning and deleting development environments on their server."""

import logging
import shlex
from datetime import timedelta
from urllib.parse import quote

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.clock import utc_now
from app.core.crypto import decrypt_credential
from app.db.models.project_pools import (
    ProjectPoolDomain,
    ProjectPoolEnvironment,
    ProjectPoolProfile,
    ProjectPoolProject,
    ProjectPoolRepository,
)
from app.db.models.servers import MonitoredServer
from app.db.session import SessionLocal
from app.services.project_pools.environment_nginx import (
    check_host_proxy,
    install_nginx_site,
    remove_nginx_site,
)
from app.services.project_pools.environment_remote import (
    EnvironmentDeleteRequested,
    add_event,
    connect_environment_server,
    environment_resource_names,
    run_environment_script,
    set_environment_stage,
)

logger = logging.getLogger(__name__)


def _check_swarm(client):
    run_environment_script(client, """set -eu
command -v docker >/dev/null 2>&1 || { echo 'Docker is not installed. Install Docker Engine first, then initialize Docker Swarm.' >&2; exit 20; }
docker info --format '{{.Swarm.ControlAvailable}}' 2>/dev/null | grep -qx true || { echo 'Docker Swarm manager is not active. Install Docker Engine and initialize Docker Swarm first.' >&2; exit 21; }
nodes=$(docker node ls --filter availability=active --format '{{.ID}}' | wc -l | tr -d ' ')
[ "$nodes" = 1 ] || { echo 'This development-environment plan requires a single active Swarm node.' >&2; exit 27; }
command -v ss >/dev/null 2>&1 || { echo 'Install iproute2 (ss) before creating development environments.' >&2; exit 28; }
""", timeout=35)


def _allocate_host_port(client, environment_id):
    with SessionLocal() as database:
        reserved = set(database.scalars(select(ProjectPoolEnvironment.host_port).where(
            ProjectPoolEnvironment.host_port.is_not(None), ProjectPoolEnvironment.id != environment_id,
        )).all())
    listening = run_environment_script(client, "ss -H -ltn | awk '{ n=split($4, a, \":\"); if (n) print a[n] }'", timeout=20)
    occupied = {int(value) for value in listening.splitlines() if value.isdigit()}
    for port in range(20000, 30000):
        if port in reserved or port in occupied:
            continue
        try:
            with SessionLocal.begin() as database:
                environment = database.scalar(select(ProjectPoolEnvironment)
                    .where(ProjectPoolEnvironment.id == environment_id).with_for_update())
                if not environment:
                    raise RuntimeError("Environment request is no longer available.")
                environment.host_port = port
                environment.app_container_name = environment_resource_names(environment)["app"]
            return port
        except IntegrityError:
            continue
    raise RuntimeError("No free loopback port is available in the Observer environment range (20000–29999).")


def _resource_data(environment_id):
    with SessionLocal() as database:
        environment = database.get(ProjectPoolEnvironment, environment_id)
        if not environment:
            raise RuntimeError("Environment not found.")
        project = database.get(ProjectPoolProject, environment.project_id)
        repository = database.get(ProjectPoolRepository, project.repository_id) if project else None
        profile = database.scalar(select(ProjectPoolProfile).where(ProjectPoolProfile.project_id == environment.project_id))
        server = database.get(MonitoredServer, environment.server_id)
        domain = database.get(ProjectPoolDomain, environment.domain_id) if environment.domain_id else None
        if not all((project, repository, profile, server, domain)):
            raise RuntimeError("The project profile, server, or domain is no longer available.")
        for path_value in (profile.dockerfile_path, profile.build_context):
            normalized = str(path_value or "").replace("\\", "/")
            if (not normalized or normalized.startswith("/") or ":" in normalized
                    or any(part in {"", ".."} for part in normalized.split("/"))):
                raise RuntimeError("Set Dockerfile and build context to safe relative paths inside the repository.")
        if not repository.url.startswith("https://"):
            raise RuntimeError("Only HTTPS Git repository URLs are supported for environment cloning.")
        return {
            "env": environment, "server": server, "domain": domain, "profile": profile,
            "repository": repository, "names": environment_resource_names(environment),
            "password": decrypt_credential(environment.database_password_encrypted) if environment.database_password_encrypted else "",
            "token": decrypt_credential(profile.git_token_encrypted) if profile.git_token_encrypted else "",
        }


def _cleanup_remote(client, environment, names, domain):
    q = shlex.quote
    remove_nginx_site(client, environment, domain)
    run_environment_script(client, f"""set -eu
docker rm -f {q(names["app"])} >/dev/null 2>&1 || true
docker service rm {q(names["app"])} {q(names["db"])} >/dev/null 2>&1 || true
for attempt in $(seq 1 30); do docker image rm -f {q(names["image"])} >/dev/null 2>&1 && break; sleep 1; done
docker volume rm {q(names["volume"])} >/dev/null 2>&1 || true
docker network rm {q(names["network"])} >/dev/null 2>&1 || true
case {q(names["root"])} in /var/tmp/observer-environments/*) rm -rf -- {q(names["root"])} ;; *) echo 'Workspace path failed its safety check.' >&2; exit 26 ;; esac
""", timeout=180)


def provision_environment(environment_id):
    token = password = ""
    names = {}
    client = None
    try:
        data = _resource_data(environment_id)
        environment, server, domain = data["env"], data["server"], data["domain"]
        profile, repository, names = data["profile"], data["repository"], data["names"]
        password, token = data["password"], data["token"]
        q = shlex.quote
        with SessionLocal.begin() as database:
            current = database.get(ProjectPoolEnvironment, environment_id)
            if current:
                current.started_at = current.started_at or utc_now()
                current.workspace_path = names["workspace"]
                current.app_container_name = names["app"]
                current.db_service_name = names["db"]
                current.network_name = names["network"]
                add_event(database, current, "provision", "preparing", "Checking Docker Swarm, host Nginx, and Certbot.")
        client = connect_environment_server(server)
        _check_swarm(client)
        check_host_proxy(client)
        set_environment_stage(environment_id, "preparing", "Cloning the selected branch into an isolated workspace.")
        run_environment_script(client, f"""set -eu
mkdir -p /var/tmp/observer-environments
chmod 755 /var/tmp/observer-environments
docker rm -f {q(names["app"])} >/dev/null 2>&1 || true
docker service rm {q(names["app"])} {q(names["db"])} >/dev/null 2>&1 || true
docker volume rm {q(names["volume"])} >/dev/null 2>&1 || true
docker network rm {q(names["network"])} >/dev/null 2>&1 || true
rm -rf -- {q(names["root"])}
mkdir -p {q(names["root"])}
""", timeout=60)
        if token:
            clone = f"""export OBSERVER_GIT_TOKEN={q(token)}
askpass={q('/tmp/observer-askpass-' + environment.public_id)}
cat > "$askpass" <<'OBSERVER_ASKPASS'
#!/bin/sh
case "$1" in *Username*) printf '%s\\n' 'x-access-token' ;; *) printf '%s\\n' "$OBSERVER_GIT_TOKEN" ;; esac
OBSERVER_ASKPASS
chmod 700 "$askpass"
GIT_ASKPASS="$askpass" GIT_TERMINAL_PROMPT=0 git clone --depth 1 --branch {q(environment.branch)} {q(repository.url)} {q(names["workspace"])}
rm -f "$askpass"
unset OBSERVER_GIT_TOKEN
"""
        else:
            clone = f"git clone --depth 1 --branch {q(environment.branch)} {q(repository.url)} {q(names['workspace'])}\n"
        commit = run_environment_script(client, f"""set -eu
command -v git >/dev/null 2>&1 || {{ echo 'Git is not installed on this server.' >&2; exit 23; }}
{clone}
chmod -R a+rX {q(names["workspace"])}
git -C {q(names["workspace"])} rev-parse HEAD
""", timeout=300).splitlines()[-1].strip()
        with SessionLocal.begin() as database:
            current = database.get(ProjectPoolEnvironment, environment_id)
            if current:
                current.commit_sha = commit[:64]
                add_event(database, current, "git", "success", f"Branch {environment.branch} checked out at commit {commit[:12]}.")

        set_environment_stage(environment_id, "starting", "Creating the private project network and configured database resources.")
        network_driver = "overlay --attachable" if profile.uses_database else "bridge"
        database_setup = ""
        if profile.uses_database:
            database_setup = f"""docker volume create {q(names["volume"])} >/dev/null
docker service create --name {q(names["db"])} --network {q(names["network"])} --network-alias db --env POSTGRES_DB={q(profile.database_name)} --env POSTGRES_USER={q(profile.database_user)} --env POSTGRES_PASSWORD={q(password)} --mount type=volume,src={q(names["volume"])},dst=/var/lib/postgresql/data --limit-memory 512m --label observer.environment={q(environment.public_id)} {q(profile.database_image)} >/dev/null
"""
        run_environment_script(client, f"""set -eu
docker network create --driver {network_driver} {q(names["network"])} >/dev/null
{database_setup}
""", timeout=90)
        if profile.uses_database:
            run_environment_script(client, f"""set -eu
ready=0
for attempt in $(seq 1 60); do
  if docker run --rm --network {q(names["network"])} --env PGPASSWORD={q(password)} {q(profile.database_image)} pg_isready -h db -U {q(profile.database_user)} -d {q(profile.database_name)} >/dev/null 2>&1; then ready=1; break; fi
  sleep 2
done
[ "$ready" = 1 ] || {{ echo 'The environment database did not become ready in time.' >&2; exit 24; }}
""", timeout=150)

        database_url = (
            f"postgresql://{quote(profile.database_user, safe='')}:{quote(password, safe='')}"
            f"@db:5432/{quote(profile.database_name, safe='')}" if profile.uses_database else ""
        )
        set_environment_stage(environment_id, "building", f"Building the project image from {profile.dockerfile_path}.")
        image = q(names["image"])
        dockerfile = q(names["workspace"] + "/" + profile.dockerfile_path)
        context = q(names["workspace"] + "/" + profile.build_context)
        run_environment_script(client, f"""set -eu
docker build --file {dockerfile} --tag {image} {context}
""", timeout=1800)
        with SessionLocal.begin() as database:
            current = database.get(ProjectPoolEnvironment, environment_id)
            if current:
                add_event(database, current, "build", "success", f"Built repository commit {commit[:12]} as {names['image']}.")

        if profile.seed_command.strip():
            set_environment_stage(environment_id, "seeding", "Running the configured seed command from the built project image.")
            run_environment_script(client, f"""set -eu
docker run --rm --network {q(names["network"])} --env DATABASE_URL={q(database_url)} --entrypoint sh {image} -lc {q(profile.seed_command.strip())}
""", timeout=900)
            with SessionLocal.begin() as database:
                current = database.get(ProjectPoolEnvironment, environment_id)
                if current:
                    add_event(database, current, "seed", "success", "The configured seed command completed.")

        set_environment_stage(environment_id, "starting", "Starting the app on loopback and configuring the host Nginx site.")
        host_port = _allocate_host_port(client, environment_id)
        command_override = f"--entrypoint sh {image} -lc {q(profile.start_command.strip())}" if profile.start_command.strip() else image
        database_env = f"--env DATABASE_URL={q(database_url)}" if profile.uses_database else ""
        run_environment_script(client, f"""set -eu
docker run --detach --name {q(names["app"])} --restart unless-stopped --network {q(names["network"])} --publish 127.0.0.1:{host_port}:{int(profile.app_port)} {database_env} --cpus {q(str(profile.cpu_limit))} --memory {q(str(profile.memory_limit_mb) + 'm')} --label observer.environment={q(environment.public_id)} {command_override} >/dev/null
""", timeout=90)
        set_environment_stage(environment_id, "starting", "Waiting for the app to answer through its loopback port.")
        run_environment_script(client, f"""set -eu
ready=0
for attempt in $(seq 1 90); do
  code=$(curl --connect-timeout 3 --max-time 6 -sS -o /dev/null -w '%{{http_code}}' {q('http://127.0.0.1:' + str(host_port) + profile.healthcheck_path)} 2>/dev/null || true)
  case "$code" in 2??) ready=1; break ;; esac
  sleep 2
done
[ "$ready" = 1 ] || {{ echo 'The app did not pass its loopback HTTP readiness check. Check its start command, app port, and health path.' >&2; exit 25; }}
""", timeout=220)
        install_nginx_site(client, environment, domain.domain, host_port)
        set_environment_stage(environment_id, "starting", "Requesting the HTTPS certificate through Certbot.")
        run_environment_script(client, f"""set -eu
if [ "$(id -u)" -eq 0 ]; then root() {{ "$@"; }}; else root() {{ sudo -n "$@"; }}; fi
root certbot --nginx --non-interactive --agree-tos --register-unsafely-without-email --redirect -d {q(domain.domain)}
""", timeout=600)
        set_environment_stage(environment_id, "starting", "Waiting for the HTTPS readiness check.")
        url = f"https://{domain.domain}"
        run_environment_script(client, f"""set -eu
ready=0
for attempt in $(seq 1 90); do
  code=$(curl --connect-timeout 4 --max-time 8 -k -sS -o /dev/null -w '%{{http_code}}' --connect-to {q(domain.domain + ':443:127.0.0.1:443')} {q(url + profile.healthcheck_path)} 2>/dev/null || true)
  case "$code" in 2??) ready=1; break ;; esac
  sleep 2
done
  [ "$ready" = 1 ] || {{ echo 'The app did not pass HTTPS readiness. Check its start command, app port, Nginx, certificate, and health path.' >&2; exit 25; }}
""", timeout=220)
        with SessionLocal.begin() as database:
            current = database.get(ProjectPoolEnvironment, environment_id)
            if current.operation == "delete":
                raise EnvironmentDeleteRequested("Cleanup was requested while the environment was being provisioned.")
            current.status = "ready"
            current.health_status = "healthy"
            current.ready_url = url
            current.last_error = ""
            current.finished_at = utc_now()
            current.expires_at = utc_now() + timedelta(minutes=current.ttl_minutes)
            leased_domain = database.get(ProjectPoolDomain, current.domain_id) if current.domain_id else None
            if leased_domain:
                leased_domain.is_consumed = True
            add_event(database, current, "readiness", "ready", "HTTPS health check through host Nginx returned a successful response.")
    except Exception as error:
        with SessionLocal.begin() as database:
            current = database.get(ProjectPoolEnvironment, environment_id)
            if current and current.operation == "delete":
                # Keep the status the delete request set; the queued cleanup removes what was created.
                add_event(database, current, "provision", current.status, "Provisioning stopped because cleanup was requested.")
                return
        message = str(error)
        for secret in (token, password):
            if secret:
                message = message.replace(secret, "[redacted]")
        message = message[-1700:] or "Environment provisioning failed."
        cleanup_error = ""
        if client and names:
            try:
                _cleanup_remote(client, environment, names, domain.domain if domain else "")
            except Exception as cleanup:
                cleanup_error = str(cleanup)[-600:]
        with SessionLocal.begin() as database:
            current = database.get(ProjectPoolEnvironment, environment_id)
            if current:
                current.status = "cleanup_failed" if cleanup_error else "failed"
                current.operation = "delete" if cleanup_error else "provision"
                current.health_status = "failed"
                current.last_error = (message + (f" Cleanup failed: {cleanup_error}" if cleanup_error else ""))[:1800]
                current.finished_at = utc_now()
                if not cleanup_error:
                    current.host_port = None
                if not cleanup_error and current.domain_id:
                    leased_domain = database.get(ProjectPoolDomain, current.domain_id)
                    if leased_domain:
                        leased_domain.is_consumed = False
                add_event(database, current, "provision", current.status, current.last_error)
    finally:
        if client:
            client.close()


def delete_environment_resources(environment_id):
    with SessionLocal() as database:
        environment = database.get(ProjectPoolEnvironment, environment_id)
        if not environment:
            return
        server = database.get(MonitoredServer, environment.server_id)
        domain = database.get(ProjectPoolDomain, environment.domain_id) if environment.domain_id else None
        names = environment_resource_names(environment)
    client = None
    try:
        if not server:
            raise RuntimeError("The registered server is unavailable; restore it before retrying cleanup.")
        client = connect_environment_server(server)
        _cleanup_remote(client, environment, names, domain.domain if domain else "")
        with SessionLocal.begin() as database:
            environment = database.get(ProjectPoolEnvironment, environment_id)
            if environment:
                environment.status = "deleted"
                environment.health_status = "stopped"
                environment.last_error = ""
                environment.database_password_encrypted = ""
                environment.host_port = None
                environment.deleted_at = environment.finished_at = utc_now()
                if environment.domain_id:
                    domain = database.get(ProjectPoolDomain, environment.domain_id)
                    if domain:
                        domain.is_consumed = False
                add_event(database, environment, "cleanup", "deleted", "Services, database volume, private network, workspace, and domain lease were released.")
    except Exception as error:
        with SessionLocal.begin() as database:
            environment = database.get(ProjectPoolEnvironment, environment_id)
            if environment:
                environment.status = "cleanup_failed"
                environment.operation = "delete"
                environment.last_error = str(error)[-1800:]
                environment.finished_at = utc_now()
                add_event(database, environment, "cleanup", "cleanup_failed", environment.last_error)
    finally:
        if client:
            client.close()
