"""Starting, listing, stopping and live-streaming command runs."""

import asyncio
import json

import jwt
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.encoders import jsonable_encoder
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_feature_access
from app.api.routes.commands.common import require_project_role
from app.core.clock import utc_now
from app.core.config import get_settings
from app.core.security import COOKIE_NAME, JWT_ALGORITHM
from app.db.models.commands import ServerCommandProject, ServerCommandRun
from app.db.models.users import User
from app.db.session import SessionLocal
from app.schemas.commands import CommandRunRequest
from app.services.access.features import has_feature_access
from app.services.commands.run_start import start_server_command_project
from app.services.commands.run_state import serialize_command_run

router = APIRouter(prefix="/api/v1/command-projects", tags=["server commands"])


@router.post("/{project_id}/run", status_code=status.HTTP_202_ACCEPTED)
def run_command_project(
    project_id: int,
    payload: CommandRunRequest | None = None,
    user: User = Depends(require_feature_access("commands")),
    database: Session = Depends(get_db),
) -> dict:
    require_project_role(user, project_id, database, "operator")
    try:
        return start_server_command_project(
            project_id,
            user.id,
            allow_variables=True,
            variables=payload.variables if payload else {},
        )
    except RuntimeError as error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from None
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error)) from None
    except LookupError as error:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from None


@router.post("/{project_id}/commands/{command_id}/run", status_code=status.HTTP_202_ACCEPTED)
def run_single_command(
    project_id: int,
    command_id: int,
    payload: CommandRunRequest | None = None,
    user: User = Depends(require_feature_access("commands")),
    database: Session = Depends(get_db),
) -> dict:
    require_project_role(user, project_id, database, "operator")
    try:
        return start_server_command_project(
            project_id,
            user.id,
            command_id,
            allow_variables=True,
            variables=payload.variables if payload else {},
        )
    except RuntimeError as error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from None
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error)) from None
    except LookupError as error:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(error)) from None


@router.get("/{project_id}/runs")
def list_project_runs(
    project_id: int,
    limit: int = Query(default=20, ge=1, le=100),
    user: User = Depends(require_feature_access("commands")),
    database: Session = Depends(get_db),
) -> list[dict]:
    project = database.get(ServerCommandProject, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command project not found")
    require_project_role(user, project_id, database, "operator")
    runs = database.scalars(
        select(ServerCommandRun)
        .where(ServerCommandRun.project_id == project_id)
        .order_by(ServerCommandRun.started_at.desc(), ServerCommandRun.id.desc())
        .limit(limit)
    ).all()
    return [serialize_command_run(run) for run in runs]


@router.get("/{project_id}/runs/{run_id}")
def get_project_run(
    project_id: int,
    run_id: int,
    user: User = Depends(require_feature_access("commands")),
    database: Session = Depends(get_db),
) -> dict:
    run = database.get(ServerCommandRun, run_id)
    if not run or run.project_id != project_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command run not found")
    require_project_role(user, project_id, database, "operator")
    return serialize_command_run(run)


@router.post("/{project_id}/runs/{run_id}/stop", status_code=status.HTTP_202_ACCEPTED)
def stop_project_run(
    project_id: int,
    run_id: int,
    user: User = Depends(require_feature_access("commands")),
    database: Session = Depends(get_db),
) -> dict:
    require_project_role(user, project_id, database, "operator")
    run = database.scalar(
        select(ServerCommandRun)
        .where(ServerCommandRun.id == run_id, ServerCommandRun.project_id == project_id)
        .with_for_update()
    )
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command run not found")
    if run.status == "stopping":
        return serialize_command_run(run)
    if run.status == "queued":
        results = list(run.command_results or [])
        for command in results:
            if command.get("status") == "pending":
                command["status"] = "skipped"
                command["error_message"] = "Skipped because the command run was stopped before it started."
        run.command_results = results
        run.status = "cancelled"
        run.finished_at = utc_now()
        run.variables_encrypted = ""
    elif run.status == "running":
        run.status = "stopping"
    else:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This command run has already finished")
    run.revision = (run.revision or 0) + 1
    database.commit()
    database.refresh(run)
    return serialize_command_run(run)


@router.get("/{project_id}/runs/{run_id}/stream")
async def stream_project_run(
    project_id: int,
    run_id: int,
    request: Request,
    user: User = Depends(require_feature_access("commands")),
) -> StreamingResponse:
    with SessionLocal() as database:
        run = database.get(ServerCommandRun, run_id)
        if not run or run.project_id != project_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Command run not found")
        require_project_role(user, project_id, database, "operator")

    async def events():
        last_revision = -1
        last_heartbeat = asyncio.get_running_loop().time()
        next_authorization_check = 0.0
        while not await request.is_disconnected():
            if asyncio.get_running_loop().time() >= next_authorization_check:
                token = request.cookies.get(COOKIE_NAME)
                authorization = request.headers.get("authorization", "")
                scheme, _, credentials = authorization.partition(" ")
                if scheme.lower() == "bearer" and credentials:
                    token = credentials
                authorized = False
                if token:
                    try:
                        claims = jwt.decode(token, get_settings().secret_key, algorithms=[JWT_ALGORITHM])
                        subject = claims.get("sub")
                        token_version = claims.get("ver")
                        if subject and str(subject).isdigit():
                            with SessionLocal() as database:
                                current_user = database.get(User, int(subject))
                                project = database.get(ServerCommandProject, project_id)
                                if (
                                    current_user
                                    and current_user.id == user.id
                                    and current_user.is_active
                                    and token_version == current_user.token_version
                                    and project
                                    and not project.is_archived
                                    and has_feature_access(current_user, "commands", project_id)
                                ):
                                    try:
                                        require_project_role(current_user, project_id, database, "operator")
                                        authorized = True
                                    except HTTPException:
                                        pass
                    except jwt.PyJWTError:
                        pass
                if not authorized:
                    yield "event: error\ndata: {\"detail\":\"Command project access was revoked\"}\n\n"
                    break
                next_authorization_check = asyncio.get_running_loop().time() + 5

            def load_snapshot():
                with SessionLocal() as database:
                    current = database.get(ServerCommandRun, run_id)
                    if not current or current.project_id != project_id:
                        return None
                    return serialize_command_run(current)

            snapshot = await asyncio.to_thread(load_snapshot)
            if snapshot is None:
                break
            revision = snapshot.get("revision", 0)
            if revision != last_revision:
                payload = json.dumps(jsonable_encoder(snapshot), separators=(",", ":"))
                yield f"id: {revision}\nevent: update\ndata: {payload}\n\n"
                last_revision = revision
                last_heartbeat = asyncio.get_running_loop().time()
                if snapshot["status"] not in {"queued", "running", "stopping"}:
                    break
            elif asyncio.get_running_loop().time() - last_heartbeat >= 15:
                yield ": keep-alive\n\n"
                last_heartbeat = asyncio.get_running_loop().time()
            await asyncio.sleep(0.5)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
