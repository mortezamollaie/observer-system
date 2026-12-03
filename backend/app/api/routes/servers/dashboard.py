"""Fleet summary shown on the dashboard."""

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db
from app.api.routes.commands.common import project_access_condition
from app.api.routes.servers.common import serialize_server, server_is_stale
from app.db.models.commands import ServerCommandProject, ServerCommandRun
from app.db.models.deployments import AutoDeploymentDelivery, AutoDeploymentProject
from app.db.models.servers import MonitoredServer, ServerContainer, ServerMetricsSample
from app.db.models.users import User
from app.services.access.servers import visible_server_filter

router = APIRouter(prefix="/api/v1/servers", tags=["servers"])


@router.get("/dashboard/summary")
def server_dashboard_summary(
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    query = select(MonitoredServer).where(
        MonitoredServer.is_archived.is_(False),
        MonitoredServer.is_setup_pending.is_(False),
    ).order_by(MonitoredServer.created_at.desc())
    access_filter = visible_server_filter(user, database)
    if access_filter is not None:
        query = query.where(access_filter)
    servers = database.scalars(query).all()
    total_servers = len(servers)
    active_servers = sum(server.is_active for server in servers)
    ssh_configured = sum(
        bool(server.ssh_private_key_encrypted or (server.server_group and server.server_group.ssh_private_key_encrypted))
        for server in servers
    )
    ssh_reachable = sum(server.last_ssh_status == "success" and not server_is_stale(server) for server in servers)
    latest_metrics_by_server: dict[int, dict] = {}
    server_ids = [server.id for server in servers]
    if server_ids:
        latest_successful_metrics = (
            select(
                ServerMetricsSample.server_id.label("server_id"),
                ServerMetricsSample.cpu_percent.label("cpu_percent"),
                ServerMetricsSample.memory_percent.label("memory_percent"),
                ServerMetricsSample.disk_percent.label("disk_percent"),
                ServerMetricsSample.collected_at.label("collected_at"),
                func.row_number().over(
                    partition_by=ServerMetricsSample.server_id,
                    order_by=ServerMetricsSample.collected_at.desc(),
                ).label("sample_rank"),
            )
            .where(
                ServerMetricsSample.server_id.in_(server_ids),
                ServerMetricsSample.status == "success",
            )
            .subquery()
        )
        metric_rows = database.execute(
            select(latest_successful_metrics).where(latest_successful_metrics.c.sample_rank == 1)
        ).mappings()
        latest_metrics_by_server = {
            row["server_id"]: {
                "cpu_percent": row["cpu_percent"],
                "memory_percent": row["memory_percent"],
                "disk_percent": row["disk_percent"],
                "collected_at": row["collected_at"],
            }
            for row in metric_rows
        }
    serialized_servers = []
    for server in servers:
        server_data = serialize_server(server).model_dump(mode="json")
        server_data["latest_metrics"] = latest_metrics_by_server.get(server.id)
        serialized_servers.append(server_data)

    container_conditions = [
        MonitoredServer.is_archived.is_(False),
        MonitoredServer.is_setup_pending.is_(False),
    ]
    if access_filter is not None:
        container_conditions.append(access_filter)
    container_state_rows = database.execute(
        select(ServerContainer.state, func.count(ServerContainer.id))
        .join(MonitoredServer, MonitoredServer.id == ServerContainer.server_id)
        .where(*container_conditions)
        .group_by(ServerContainer.state)
    ).all()
    container_status = {"total": 0, "running": 0, "stopped": 0, "other": 0}
    for state, count in container_state_rows:
        count = int(count)
        normalized_state = (state or "").strip().lower()
        container_status["total"] += count
        if normalized_state == "running":
            container_status["running"] += count
        elif normalized_state in {"exited", "dead", "stopped"}:
            container_status["stopped"] += count
        else:
            container_status["other"] += count

    command_run_query = (
        select(ServerCommandRun, ServerCommandProject.name)
        .join(ServerCommandProject, ServerCommandProject.id == ServerCommandRun.project_id)
        .where(ServerCommandProject.is_archived.is_(False))
    )
    command_access_filter = project_access_condition(user)
    if command_access_filter is not None:
        command_run_query = command_run_query.where(command_access_filter)
    recent_command_runs = database.execute(
        command_run_query
        .order_by(ServerCommandRun.started_at.desc(), ServerCommandRun.id.desc())
        .limit(5)
    ).all()
    serialized_command_runs = [
        {
            "id": run.id,
            "project_id": run.project_id,
            "project_name": project_name,
            "server_name": run.server_name,
            "status": run.status,
            "scope": run.scope,
            "started_at": run.started_at,
            "finished_at": run.finished_at,
        }
        for run, project_name in recent_command_runs
    ]

    recent_deployments = None
    if user.is_admin:
        deployment_rows = database.execute(
            select(
                AutoDeploymentDelivery,
                AutoDeploymentProject.name,
                AutoDeploymentProject.provider,
                ServerCommandRun.status,
            )
            .join(AutoDeploymentProject, AutoDeploymentProject.id == AutoDeploymentDelivery.project_id)
            .outerjoin(ServerCommandRun, ServerCommandRun.id == AutoDeploymentDelivery.command_run_id)
            .order_by(AutoDeploymentDelivery.received_at.desc(), AutoDeploymentDelivery.id.desc())
            .limit(5)
        ).all()
        recent_deployments = [
            {
                "id": delivery.id,
                "project_name": project_name,
                "provider": provider,
                "branch": delivery.branch,
                "event_name": delivery.event_name,
                "status": run_status or delivery.status,
                "received_at": delivery.received_at,
            }
            for delivery, project_name, provider, run_status in deployment_rows
        ]

    return {
        "total_servers": total_servers,
        "active_servers": active_servers,
        "inactive_servers": total_servers - active_servers,
        "ssh_configured": ssh_configured,
        "ssh_reachable": ssh_reachable,
        "servers": serialized_servers,
        "container_status": container_status,
        "recent_deployments": recent_deployments,
        "recent_command_runs": serialized_command_runs,
    }
