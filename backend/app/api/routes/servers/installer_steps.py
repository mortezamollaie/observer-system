"""Step-by-step DNS, Docker and Nginx installers run directly from the browser."""

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db
from app.api.routes.servers.common import get_accessible_server
from app.core.clock import utc_now
from app.db.models.servers import ServerAuditEvent
from app.db.models.users import User
from app.schemas.server_operations import DnsChangePayload
from app.services.installers.dns import dns_remote_result, inspect_dns_support
from app.services.installers.docker import docker_remote_result, inspect_docker_support
from app.services.installers.nginx import inspect_nginx_support, nginx_remote_result
from app.services.servers.remote_shell import open_ssh_client

router = APIRouter(prefix="/api/v1/servers", tags=["server tools"])


@router.post("/{server_id}/dns/preflight")
def prepare_dns_change(
    server_id: int,
    payload: DnsChangePayload,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    server = get_accessible_server(database, user, server_id, "maintainer")
    client = None
    try:
        client = open_ssh_client(server)
        return inspect_dns_support(client, payload.nameservers)
    except TimeoutError:
        raise HTTPException(status_code=504, detail="DNS preflight timed out while checking the server") from None
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Could not inspect DNS support on the selected server") from None
    finally:
        if client:
            client.close()


@router.post("/{server_id}/dns/steps/{step_id}")
def run_dns_change_step(
    server_id: int,
    step_id: str,
    payload: DnsChangePayload,
    request: Request,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    server = get_accessible_server(database, user, server_id, "maintainer")
    if step_id not in {"directory", "configuration", "enable", "restart", "verify"}:
        raise HTTPException(status_code=422, detail="Unknown DNS configuration step")
    audit = ServerAuditEvent(
        server_id=server_id,
        user_id=user.id,
        event_type="dns_change",
        target="Persistent DNS configuration",
        status="running",
        detail=f"{step_id}: {' '.join(payload.nameservers)}",
        remote_address=(request.headers.get("x-forwarded-for", "").split(",")[0].strip() or (request.client.host if request.client else ""))[:100],
    )
    database.add(audit)
    database.commit()

    client = None
    try:
        client = open_ssh_client(server)
        inspection = inspect_dns_support(client, payload.nameservers)
        step = next((item for item in inspection["steps"] if item["id"] == step_id), None)
        if not step:
            raise HTTPException(status_code=422, detail="Unknown DNS configuration step")
        code, stdout, stderr = dns_remote_result(client, step["command"], timeout=45)
        if code != 0:
            audit.status = "failed"
            audit.detail = f"{step_id}; exit={code}; {' '.join(payload.nameservers)}"
            raise HTTPException(status_code=502, detail=(stderr or stdout or "The DNS command failed.")[:1000])
        audit.status = "success"
        audit.detail = f"{step_id}; exit=0; {' '.join(payload.nameservers)}"
        return {
            "status": "success",
            "step_id": step_id,
            "command": step["command"],
            "output": stdout[:8000],
        }
    except TimeoutError:
        audit.status = "failed"
        audit.detail = f"{step_id}; timeout; {' '.join(payload.nameservers)}"
        raise HTTPException(status_code=504, detail="The DNS command timed out") from None
    except HTTPException as error:
        if audit.status == "running":
            audit.status = "failed"
            audit.detail = f"{step_id}; HTTP {error.status_code}; {' '.join(payload.nameservers)}"
        raise
    except Exception:
        audit.status = "failed"
        audit.detail = f"{step_id}; remote execution failed; {' '.join(payload.nameservers)}"
        raise HTTPException(status_code=502, detail="Remote DNS command failed") from None
    finally:
        if client:
            client.close()
        audit.finished_at = utc_now()
        database.commit()


@router.post("/{server_id}/docker-install/preflight")
def prepare_docker_install(
    server_id: int,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    server = get_accessible_server(database, user, server_id, "maintainer")
    client = None
    try:
        client = open_ssh_client(server)
        return inspect_docker_support(client)
    except TimeoutError:
        raise HTTPException(status_code=504, detail="Docker preflight timed out while checking the server") from None
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Could not inspect APT and Docker support on the selected server") from None
    finally:
        if client:
            client.close()


@router.post("/{server_id}/docker-install/steps/{step_id}")
def run_docker_install_step(
    server_id: int,
    step_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    server = get_accessible_server(database, user, server_id, "maintainer")
    allowed_steps = {
        "apt-update", "prerequisites", "keyrings", "signing-key", "key-permissions",
        "repository", "repository-update", "packages", "service", "verify",
    }
    if step_id not in allowed_steps:
        raise HTTPException(status_code=422, detail="Unknown Docker installation step")

    audit = ServerAuditEvent(
        server_id=server_id,
        user_id=user.id,
        event_type="docker_install",
        target="Docker Engine and Compose v2",
        status="running",
        detail=step_id,
        remote_address=(request.headers.get("x-forwarded-for", "").split(",")[0].strip() or (request.client.host if request.client else ""))[:100],
    )
    database.add(audit)
    database.commit()

    client = None
    try:
        client = open_ssh_client(server)
        inspection = inspect_docker_support(client)
        step = next((item for item in inspection["steps"] if item["id"] == step_id), None)
        if not step:
            raise HTTPException(status_code=422, detail="Unknown Docker installation step")
        timeout = 600 if step_id in {"apt-update", "prerequisites", "repository-update", "packages"} else 120
        code, stdout, stderr = docker_remote_result(client, step["command"], timeout=timeout)
        if code != 0:
            audit.status = "failed"
            audit.detail = f"{step_id}; exit={code}"
            raise HTTPException(status_code=502, detail=(stderr or stdout or "The Docker installation command failed.")[-1500:])
        audit.status = "success"
        audit.detail = f"{step_id}; exit=0"
        return {
            "status": "success",
            "step_id": step_id,
            "command": step["command"],
            "output": stdout[-16000:],
            "distribution": inspection["distribution"],
            "codename": inspection["codename"],
            "architecture": inspection["architecture"],
        }
    except TimeoutError:
        audit.status = "failed"
        audit.detail = f"{step_id}; timeout"
        raise HTTPException(status_code=504, detail="Docker installation command timed out") from None
    except HTTPException as error:
        if audit.status == "running":
            audit.status = "failed"
            audit.detail = f"{step_id}; HTTP {error.status_code}"
        raise
    except Exception:
        audit.status = "failed"
        audit.detail = f"{step_id}; remote execution failed"
        raise HTTPException(status_code=502, detail="Remote Docker installation command failed") from None
    finally:
        if client:
            client.close()
        audit.finished_at = utc_now()
        database.commit()


@router.post("/{server_id}/nginx-install/preflight")
def prepare_nginx_install(
    server_id: int,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    server = get_accessible_server(database, user, server_id, "maintainer")
    client = None
    try:
        client = open_ssh_client(server)
        return inspect_nginx_support(client)
    except TimeoutError:
        raise HTTPException(status_code=504, detail="Nginx preflight timed out while checking the server") from None
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Could not inspect APT and Nginx support on the selected server") from None
    finally:
        if client:
            client.close()


@router.post("/{server_id}/nginx-install/steps/{step_id}")
def run_nginx_install_step(
    server_id: int,
    step_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    server = get_accessible_server(database, user, server_id, "maintainer")
    allowed_steps = {"apt-update", "packages", "config-test", "service", "verify"}
    if step_id not in allowed_steps:
        raise HTTPException(status_code=422, detail="Unknown Nginx installation step")

    audit = ServerAuditEvent(
        server_id=server_id,
        user_id=user.id,
        event_type="nginx_install",
        target="Nginx web server",
        status="running",
        detail=step_id,
        remote_address=(request.headers.get("x-forwarded-for", "").split(",")[0].strip() or (request.client.host if request.client else ""))[:100],
    )
    database.add(audit)
    database.commit()

    client = None
    try:
        client = open_ssh_client(server)
        inspection = inspect_nginx_support(client)
        step = next((item for item in inspection["steps"] if item["id"] == step_id), None)
        if not step:
            raise HTTPException(status_code=422, detail="Unknown Nginx installation step")
        timeout = 600 if step_id in {"apt-update", "packages"} else 120
        code, stdout, stderr = nginx_remote_result(client, step["command"], timeout=timeout)
        if code != 0:
            audit.status = "failed"
            audit.detail = f"{step_id}; exit={code}"
            raise HTTPException(status_code=502, detail=(stderr or stdout or "The Nginx installation command failed.")[-1500:])
        audit.status = "success"
        audit.detail = f"{step_id}; exit=0"
        return {
            "status": "success",
            "step_id": step_id,
            "command": step["command"],
            "output": (stdout or stderr)[-16000:],
            "distribution": inspection["distribution"],
            "codename": inspection["codename"],
            "architecture": inspection["architecture"],
        }
    except TimeoutError:
        audit.status = "failed"
        audit.detail = f"{step_id}; timeout"
        raise HTTPException(status_code=504, detail="Nginx installation command timed out") from None
    except HTTPException as error:
        if audit.status == "running":
            audit.status = "failed"
            audit.detail = f"{step_id}; HTTP {error.status_code}"
        raise
    except Exception:
        audit.status = "failed"
        audit.detail = f"{step_id}; remote execution failed"
        raise HTTPException(status_code=502, detail="Remote Nginx installation command failed") from None
    finally:
        if client:
            client.close()
        audit.finished_at = utc_now()
        database.commit()
