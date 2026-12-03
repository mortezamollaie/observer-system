"""Service logs, approved service operations and the server audit trail."""

import shlex

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db
from app.api.routes.servers.common import get_accessible_server
from app.core.clock import utc_now
from app.db.models.servers import ServerAuditEvent, ServerLogSnapshot
from app.db.models.users import User
from app.schemas.server_operations import SERVICE_UNIT_PATTERN, OperationPayload
from app.services.servers.remote_shell import open_ssh_client, read_bounded

router = APIRouter(prefix="/api/v1/servers", tags=["server tools"])




@router.get("/{server_id}/logs")
def read_service_logs(
    server_id: int,
    unit: str = Query(min_length=1, max_length=160),
    lines: int = Query(default=100, ge=1, le=500),
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    server = get_accessible_server(database, user, server_id, "maintainer")
    if not SERVICE_UNIT_PATTERN.fullmatch(unit):
        raise HTTPException(status_code=422, detail="Invalid systemd service name")
    result = ""
    truncated = False
    outcome = "failed"
    client = None
    try:
        client = open_ssh_client(server)
        command = f"journalctl -u {shlex.quote(unit)} -n {lines} --no-pager -o short-iso"
        code, stdout, stderr, truncated = read_bounded(client.exec_command(command, timeout=35, get_pty=False)[1].channel, 35)
        result = stdout or stderr
        outcome = "success" if code == 0 else "failed"
    except TimeoutError:
        result, truncated, outcome = "Log query timed out.", False, "timeout"
    except HTTPException:
        result, outcome = "SSH connection failed. Check the server, SSH access, and host key.", "failed"
    except Exception:
        result, outcome = "Remote log query failed.", "failed"
    finally:
        if client:
            client.close()
    database.add(ServerLogSnapshot(
        server_id=server.id, user_id=user.id, service_name=unit,
        lines_requested=lines, status=outcome,
    ))
    database.commit()
    return {"server_id": server.id, "unit": unit, "lines": lines, "status": outcome, "output": result, "truncated": truncated}


@router.post("/{server_id}/operations")
def run_approved_operation(
    server_id: int,
    payload: OperationPayload,
    request: Request,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    server = get_accessible_server(database, user, server_id, "maintainer")
    if payload.action != "service_status" and not payload.confirm:
        raise HTTPException(status_code=422, detail="Confirm this service operation before running it")
    audit = ServerAuditEvent(
        server_id=server_id, user_id=user.id, event_type="operation",
        target=payload.unit, status="running",
        detail=payload.action,
        remote_address=(request.headers.get("x-forwarded-for", "").split(",")[0].strip() or (request.client.host if request.client else ""))[:100],
    )
    database.add(audit)
    database.commit()
    action = payload.action.removeprefix("service_")
    client = None
    try:
        client = open_ssh_client(server)
        command = f"systemctl {action} -- {shlex.quote(payload.unit)}"
        code, stdout, stderr, truncated = read_bounded(
            client.exec_command(command, timeout=35, get_pty=False)[1].channel, 35
        )
        audit.status = "success" if code == 0 else "failed"
        audit.detail = f"{payload.action}; exit={code}"
        output = stdout or stderr
    except (HTTPException, TimeoutError) as error:
        audit.status = "failed"
        audit.detail = f"{payload.action}; {str(error)[:1800]}"
        raise
    except Exception:
        audit.status = "failed"
        audit.detail = f"{payload.action}; remote execution failed"
        raise HTTPException(status_code=502, detail="Remote service operation failed.") from None
    finally:
        if client:
            client.close()
        audit.finished_at = utc_now()
        database.commit()
    return {"id": audit.id, "status": audit.status, "action": payload.action, "unit": payload.unit, "output": output[:16000], "truncated": truncated}


@router.get("/{server_id}/audit")
def list_server_audit(
    server_id: int,
    limit: int = Query(default=100, ge=1, le=500),
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> list[dict]:
    get_accessible_server(database, user, server_id, "maintainer")
    rows = database.scalars(
        select(ServerAuditEvent)
        .where(ServerAuditEvent.server_id == server_id)
        .order_by(ServerAuditEvent.started_at.desc())
        .limit(limit)
    ).all()
    users = {member.id: member for member in database.scalars(select(User).where(User.id.in_([r.user_id for r in rows if r.user_id]))).all()}
    return [{
        "id": row.id, "event_type": row.event_type, "target": row.target,
        "status": row.status, "detail": row.detail,
        "user": users[row.user_id].full_name if row.user_id in users else "Unknown user",
        "remote_address": row.remote_address, "started_at": row.started_at,
        "finished_at": row.finished_at,
    } for row in rows]
