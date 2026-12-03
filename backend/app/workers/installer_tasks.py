"""Claim, run, and recover durable server installer tasks."""

import copy
import logging

from fastapi import HTTPException
from sqlalchemy import select

from app.core.clock import utc_now
from app.db.models.servers import InstallerTask, MonitoredServer, ServerAuditEvent
from app.db.models.users import User
from app.db.session import SessionLocal
from app.services.access.servers import can_access_server

logger = logging.getLogger(__name__)
SUPPORTED_INSTALLER_TYPES = ("dns", "docker", "docker-swarm", "nginx")


def claim_next_installer_task() -> int | None:
    """Atomically claim one queued installer task."""
    with SessionLocal.begin() as database:
        task = database.scalar(
            select(InstallerTask)
            .where(
                InstallerTask.status == "queued",
                InstallerTask.installer_type.in_(SUPPORTED_INSTALLER_TYPES),
            )
            .order_by(InstallerTask.created_at, InstallerTask.id)
            .with_for_update(skip_locked=True)
            .limit(1)
        )
        if task is None:
            return None
        task.status = "running"
        task.started_at = task.started_at or utc_now()
        task.revision = (task.revision or 0) + 1
        return task.id


def recover_interrupted_installer_tasks() -> int:
    """Requeue active work after a worker restart, preserving completed steps."""
    recovered = 0
    with SessionLocal() as database:
        tasks = database.scalars(
            select(InstallerTask).where(
                InstallerTask.status == "running",
                InstallerTask.installer_type.in_(SUPPORTED_INSTALLER_TYPES),
            )
        ).all()
        for task in tasks:
            steps = copy.deepcopy(task.steps or [])
            for step in steps:
                if step.get("status") == "running":
                    step["status"] = "pending"
                    step["error"] = ""
            task.steps = steps
            task.status = "queued"
            task.error_message = ""
            task.revision = (task.revision or 0) + 1
            recovered += 1
        if recovered:
            database.commit()
    if recovered:
        logger.warning("Requeued %s installer task(s) interrupted by a worker restart", recovered)
    return recovered


def _save_task(
    task_id: int,
    *,
    status: str | None = None,
    steps: list[dict] | None = None,
    platform: dict | None = None,
    error_message: str | None = None,
    finished: bool = False,
) -> None:
    with SessionLocal() as database:
        task = database.get(InstallerTask, task_id)
        if not task:
            return
        if status is not None:
            task.status = status
        if steps is not None:
            task.steps = copy.deepcopy(steps)
        if platform is not None:
            task.platform = dict(platform)
        if error_message is not None:
            task.error_message = error_message[:2000]
        if finished:
            task.finished_at = utc_now()
        task.revision = (task.revision or 0) + 1
        database.commit()


def _set_step_status(steps: list[dict], index: int, status: str, *, output: str = "", error: str = "") -> None:
    steps[index] = {
        **steps[index],
        "status": status,
        "output": output[-16000:],
        "error": error[-2000:],
    }


def _task_context(task_id: int):
    with SessionLocal() as database:
        task = database.get(InstallerTask, task_id)
        if not task:
            return None
        server = database.get(MonitoredServer, task.server_id)
        actor = database.get(User, task.triggered_by_user_id) if task.triggered_by_user_id else None
        installer_type = task.installer_type
        inputs = dict(task.inputs or {})
        steps = copy.deepcopy(task.steps or [])
        platform = dict(task.platform or {})

        if not server or server.is_archived or not server.is_active or server.is_setup_pending:
            return {"error": "The selected server is no longer active and ready for installer tasks.", "steps": steps}
        if not actor or not actor.is_active:
            return {"error": "The user who started this installer no longer has an active account.", "steps": steps}
        authorized = can_access_server(actor, server, "maintainer", database)
        if not authorized:
            return {"error": "The user who started this installer no longer has permission to configure this server.", "steps": steps}

        return {
            "server_id": server.id,
            "actor_id": actor.id,
            "installer_type": installer_type,
            "inputs": inputs,
            "steps": steps,
            "platform": platform,
        }


def _audit_step(server_id: int, actor_id: int, installer_type: str, step_id: str, status: str = "running") -> int:
    event_type, target = {
        "dns": ("dns_change", "Persistent DNS configuration"),
        "docker": ("docker_install", "Docker Engine and Compose v2"),
        "docker-swarm": ("docker_swarm_init", "Docker Swarm manager"),
        "nginx": ("nginx_install", "Nginx web server"),
    }[installer_type]
    with SessionLocal() as database:
        audit = ServerAuditEvent(
            server_id=server_id,
            user_id=actor_id,
            event_type=event_type,
            target=target,
            status=status,
            detail=step_id,
            remote_address="",
        )
        database.add(audit)
        database.commit()
        return audit.id


def _finish_audit(audit_id: int, *, status: str, detail: str) -> None:
    with SessionLocal() as database:
        audit = database.get(ServerAuditEvent, audit_id)
        if audit:
            audit.status = status
            audit.detail = detail[:2000]
            audit.finished_at = utc_now()
            database.commit()


def execute_installer_task(task_id: int) -> None:
    context = _task_context(task_id)
    if context is None:
        return
    if context.get("error"):
        _save_task(task_id, status="failed", error_message=context["error"], finished=True)
        return

    server_id = context["server_id"]
    actor_id = context["actor_id"]
    installer_type = context["installer_type"]
    inputs = context["inputs"]
    steps = context["steps"]
    platform = context["platform"]

    try:
        from app.services.installers.dns import dns_remote_result, inspect_dns_support
        from app.services.installers.docker import (
            docker_remote_result,
            docker_swarm_remote_result,
            inspect_docker_support,
            inspect_docker_swarm_support,
        )
        from app.services.installers.nginx import inspect_nginx_support, nginx_remote_result
        from app.services.servers.remote_shell import open_ssh_client

        with SessionLocal() as database:
            server = database.get(MonitoredServer, server_id)
            if not server:
                raise RuntimeError("The selected server no longer exists.")
            client = open_ssh_client(server)
    except Exception as error:
        message = "SSH connection failed. Check the server, SSH access, and host key."
        if steps:
            _set_step_status(steps, 0, "failed", error=message)
        _save_task(task_id, status="failed", steps=steps, error_message=message, finished=True)
        logger.warning("Installer task %s could not connect: %s", task_id, error)
        return

    if not steps:
        try:
            inspection = {
                "dns": lambda: inspect_dns_support(client, inputs.get("nameservers", [])),
                "docker": lambda: inspect_docker_support(client),
                "docker-swarm": lambda: inspect_docker_swarm_support(client, inputs.get("advertise_addr")),
                "nginx": lambda: inspect_nginx_support(client),
            }[installer_type]()
            platform = {
                key: value for key, value in inspection.items()
                if key not in {"steps", "already_installed", "nameservers"}
            }
            steps = [
                {**step, "status": "pending", "output": "", "error": ""}
                for step in inspection["steps"]
            ]
            if inspection.get("already_installed"):
                for index in range(len(steps)):
                    _set_step_status(steps, index, "success")
                _save_task(task_id, status="already_installed", steps=steps, platform=platform, finished=True)
                client.close()
                return
            _save_task(task_id, status="running", steps=steps, platform=platform)
        except HTTPException as error:
            detail = error.detail if isinstance(error.detail, str) else "Installer preflight failed."
            _save_task(task_id, status="failed", error_message=detail, finished=True)
            client.close()
            return
        except TimeoutError:
            _save_task(task_id, status="failed", error_message="Installer preflight timed out while checking the server.", finished=True)
            client.close()
            return
        except Exception:
            _save_task(task_id, status="failed", error_message="Could not inspect support for this installer on the selected server.", finished=True)
            client.close()
            logger.exception("Installer task %s preflight failed", task_id)
            return

    runner = {
        "dns": dns_remote_result,
        "docker": docker_remote_result,
        "docker-swarm": docker_swarm_remote_result,
        "nginx": nginx_remote_result,
    }[installer_type]
    current_index = None
    try:
        for index, step in enumerate(steps):
            if step.get("status") == "success":
                continue
            current_index = index
            _set_step_status(steps, index, "running")
            _save_task(task_id, status="running", steps=steps)
            audit_id = _audit_step(server_id, actor_id, installer_type, step["id"])
            timeout = 600 if (
                (installer_type == "docker" and step["id"] in {"apt-update", "prerequisites", "repository-update", "packages"})
                or (installer_type == "nginx" and step["id"] in {"apt-update", "packages"})
            ) else 45 if installer_type == "dns" else 120
            try:
                code, stdout, stderr = runner(client, step["command"], timeout=timeout)
                if code != 0:
                    message = (stderr or stdout or "Remote installer command failed.").strip()[-1500:]
                    _set_step_status(steps, index, "failed", output=stdout, error=message)
                    _finish_audit(audit_id, status="failed", detail=f"{step['id']}; exit={code}")
                    _save_task(task_id, status="failed", steps=steps, error_message=message, finished=True)
                    return
                output = stdout or stderr
                _set_step_status(steps, index, "success", output=output)
                _finish_audit(audit_id, status="success", detail=f"{step['id']}; exit=0")
                _save_task(task_id, status="running", steps=steps)
            except TimeoutError:
                message = "Remote installer command timed out."
                _set_step_status(steps, index, "failed", error=message)
                _finish_audit(audit_id, status="failed", detail=f"{step['id']}; timeout")
                _save_task(task_id, status="failed", steps=steps, error_message=message, finished=True)
                return
            except Exception:
                message = "Remote installer command failed. Check SSH connectivity and server logs."
                _set_step_status(steps, index, "failed", error=message)
                _finish_audit(audit_id, status="failed", detail=f"{step['id']}; remote execution failed")
                _save_task(task_id, status="failed", steps=steps, error_message=message, finished=True)
                logger.exception("Installer task %s failed on step %s", task_id, step["id"])
                return
        _save_task(task_id, status="success", steps=steps, platform=platform, error_message="", finished=True)
    except Exception:
        message = "Installer task could not be completed. Check the saved step details and server state."
        if current_index is not None:
            _set_step_status(steps, current_index, "failed", error=message)
        _save_task(task_id, status="failed", steps=steps, error_message=message, finished=True)
        logger.exception("Installer task %s failed unexpectedly", task_id)
    finally:
        client.close()
