"""Executing a queued command run step by step on its target servers."""

import json
import logging
import shlex
import socket

import paramiko
from sqlalchemy import select

from app.core.clock import utc_now
from app.core.crypto import decrypt_credential
from app.db.models.commands import ServerCommandProject, ServerCommandRun
from app.db.session import SessionLocal
from app.services.commands.channel_output import CommandRunCancelled, read_channel_output
from app.services.commands.run_state import (
    command_run_stop_requested,
    enqueue_command_run_notifications,
    mark_cancelled_steps,
    save_run_progress,
)
from app.services.commands.run_targets import (
    command_server_data,
    connect_command_server,
    run_actor_is_authorized,
)
from app.services.commands.templates import command_variable_assignments, render_command_template
from app.services.servers.checks import safe_check_error
from app.services.servers.remote_shell import time_limited_command

logger = logging.getLogger(__name__)


def execute_server_command_run(project_id: int, run_id: int) -> None:
    """Execute a previously snapshotted run, persisting each step for polling."""
    client: paramiko.SSHClient | None = None
    run_status = "failed"
    current_server_id: int | None = None
    project_server_id: int | None = None
    working_directory = ""
    try:
        with SessionLocal() as database:
            run = database.scalar(
                select(ServerCommandRun)
                .where(ServerCommandRun.id == run_id)
                .with_for_update()
            )
            project = database.get(ServerCommandProject, project_id)
            if not run or not project:
                run_status = None
                return
            if run.status in {"stopping", "cancelled"}:
                run_status = "cancelled"
                run.command_results = mark_cancelled_steps(list(run.command_results or []))
                run.status = "cancelled"
                run.finished_at = utc_now()
                run.variables_encrypted = ""
                run.revision = (run.revision or 0) + 1
                database.commit()
                return
            if run.status != "running":
                run_status = None
                return
            run_variables = json.loads(decrypt_credential(run.variables_encrypted)) if run.variables_encrypted else {}
            project_server_id = project.server_id
            commands = list(run.command_results or [])
            working_directory = run.working_directory
            target_server_ids = [int(command.get("server_id") or project_server_id) for command in commands]
            if not run_actor_is_authorized(database, run, target_server_ids):
                run.status = "failed"
                run.finished_at = utc_now()
                run.variables_encrypted = ""
                for command in commands:
                    if command.get("status") in {"pending", "running"}:
                        command["status"] = "skipped"
                        command["error_message"] = "The initiating user no longer has access to this command project."
                run.command_results = commands
                run.revision = (run.revision or 0) + 1
                database.commit()
                return
            database.commit()

        for index, command in enumerate(commands):
            if command_run_stop_requested(run_id):
                commands = mark_cancelled_steps(commands)
                save_run_progress(run_id, commands)
                run_status = "cancelled"
                break
            target_server_id = int(command.get("server_id") or project_server_id)
            with SessionLocal() as database:
                current_run = database.get(ServerCommandRun, run_id)
                authorized = bool(
                    current_run
                    and run_actor_is_authorized(database, current_run, [target_server_id])
                )
            if not authorized:
                for skipped in commands[index:]:
                    skipped["status"] = "skipped"
                    skipped["error_message"] = "The initiating user no longer has access to this target server."
                save_run_progress(run_id, commands)
                break
            if target_server_id != current_server_id:
                if client is not None:
                    client.close()
                    client = None
                with SessionLocal() as database:
                    server_data = command_server_data(database, target_server_id)
                client = connect_command_server(server_data)
                current_server_id = target_server_id
            if command_run_stop_requested(run_id):
                commands = mark_cancelled_steps(commands)
                save_run_progress(run_id, commands)
                run_status = "cancelled"
                break
            command["status"] = "running"
            command["started_at"] = utc_now().isoformat()
            commands[index] = command
            save_run_progress(run_id, commands)
            command_working_directory = command.get("working_directory") or working_directory
            assignments = command_variable_assignments(command["command_text"], run_variables)
            rendered_command = render_command_template(command["command_text"], run_variables)
            remote_command = time_limited_command(
                f"{assignments}cd -- {shlex.quote(command_working_directory)} && {rendered_command}",
                command["timeout_seconds"],
            )
            try:
                _, stdout, _ = client.exec_command(
                    remote_command,
                    timeout=command["timeout_seconds"],
                    get_pty=False,
                )
                last_saved = ["", "", False]

                def persist_output(out: str, err: str, was_truncated: bool) -> None:
                    snapshot = (out, err, was_truncated)
                    if snapshot == tuple(last_saved):
                        return
                    command["stdout"], command["stderr"], command["truncated"] = snapshot
                    commands[index] = command
                    save_run_progress(run_id, commands)
                    last_saved[:] = snapshot

                exit_code, command["stdout"], command["stderr"], command["truncated"] = read_channel_output(
                    stdout.channel,
                    command["timeout_seconds"],
                    persist_output,
                    lambda: command_run_stop_requested(run_id),
                )
                command["exit_code"] = exit_code
                command["status"] = "success" if exit_code == 0 else "failed"
            except CommandRunCancelled as cancellation:
                command["stdout"] = cancellation.stdout
                command["stderr"] = cancellation.stderr
                command["truncated"] = cancellation.truncated
                command["status"] = "cancelled"
                command["error_message"] = "Command stopped by a user."
                command["finished_at"] = utc_now().isoformat()
                commands[index] = command
                commands = mark_cancelled_steps(commands)
                save_run_progress(run_id, commands)
                run_status = "cancelled"
                break
            except (TimeoutError, socket.timeout):
                command["status"] = "failed"
                command["error_message"] = "Command timed out; remaining commands were skipped."
            except Exception as error:
                logger.warning("Remote command failed for project_id=%s command_id=%s: %s", project_id, command["id"], error)
                command["status"] = "failed"
                command["error_message"] = "SSH command execution failed; remaining commands were skipped."
            command["finished_at"] = utc_now().isoformat()
            commands[index] = command
            save_run_progress(run_id, commands)
            if command["status"] != "success":
                for skipped in commands[index + 1:]:
                    skipped["status"] = "skipped"
                save_run_progress(run_id, commands)
                break
        if run_status != "cancelled":
            if command_run_stop_requested(run_id):
                commands = mark_cancelled_steps(commands)
                save_run_progress(run_id, commands)
                run_status = "cancelled"
            else:
                run_status = "success" if commands and all(item["status"] == "success" for item in commands) else "failed"
    except Exception as error:
        logger.warning("Remote command run failed for project_id=%s run_id=%s: %s", project_id, run_id, error)
        try:
            with SessionLocal() as database:
                run = database.scalar(
                    select(ServerCommandRun)
                    .where(ServerCommandRun.id == run_id)
                    .with_for_update()
                )
                if run and run_status is not None:
                    commands = list(run.command_results or [])
                    if run.status in {"stopping", "cancelled"}:
                        commands = mark_cancelled_steps(commands)
                        run_status = "cancelled"
                    else:
                        pending = next((item for item in commands if item["status"] in {"pending", "running"}), None)
                        if pending:
                            pending["status"] = "failed"
                            pending["finished_at"] = utc_now().isoformat()
                            pending["error_message"] = (
                                str(error) if isinstance(error, LookupError) else safe_check_error(error)
                            )
                        for item in commands:
                            if item["status"] == "pending":
                                item["status"] = "skipped"
                    run.command_results = commands
                    run.revision = (run.revision or 0) + 1
                    database.commit()
        except Exception:
            logger.exception("Unable to persist command run failure for run_id=%s", run_id)
    finally:
        if client is not None:
            try:
                client.close()
            except Exception:
                logger.warning("Unable to close SSH client for command run_id=%s", run_id)
        try:
            with SessionLocal() as database:
                run = database.scalar(
                    select(ServerCommandRun)
                    .where(ServerCommandRun.id == run_id)
                    .with_for_update()
                )
                if run and run_status is not None:
                    if run.status in {"stopping", "cancelled"}:
                        run_status = "cancelled"
                        run.command_results = mark_cancelled_steps(list(run.command_results or []))
                    run.status = run_status
                    run.finished_at = utc_now()
                    run.variables_encrypted = ""
                    run.revision = (run.revision or 0) + 1
                    enqueue_command_run_notifications(database, run)
                    database.commit()
        except Exception:
            logger.exception("Unable to close command run history for run_id=%s", run_id)
