"""Seed a development database explicitly: python -m app.scripts.seed_command_demo."""

from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.core.config import get_settings
from app.db.models.commands import (
    ServerCommand,
    ServerCommandFolder,
    ServerCommandProject,
    ServerCommandRun,
    ServerCommandTag,
)
from app.db.models.servers import MonitoredServer
from app.db.session import SessionLocal


def seed():
    if get_settings().app_env != "development":
        raise RuntimeError("Demo data can only be seeded in development")
    with SessionLocal() as db:
        def folder(name, parent=None):
            item = db.scalar(select(ServerCommandFolder).where(ServerCommandFolder.name == name, ServerCommandFolder.parent_id == parent))
            if item is None:
                item = ServerCommandFolder(name=name, parent_id=parent)
                db.add(item)
                db.flush()
            return item.id

        monitoring = folder("Monitoring")
        deployments = folder("Deployments")
        staging = folder("Staging", deployments)
        api = folder("API", staging)
        backups = folder("Backups")
        folder("Production", deployments)
        servers = []
        for i, name in enumerate(["Demo web server", "Demo database server", "Demo worker server"]):
            server = db.scalar(select(MonitoredServer).where(MonitoredServer.name == name))
            if server is None:
                server = MonitoredServer(name=name, address=f"192.0.2.{10 + i}", description="Fictional local UI test data; no SSH credentials configured.", environment="demo", is_active=True)
                db.add(server)
                db.flush()
            servers.append(server)
        tags = []
        for name in ["Demo operations", "Demo maintenance", "Demo deployment"]:
            tag = db.scalar(select(ServerCommandTag).where(ServerCommandTag.name == name))
            if tag is None:
                tag = ServerCommandTag(name=name)
                db.add(tag)
                db.flush()
            tags.append(tag)
        samples = [
            ("System overview", None, "uname -a"),
            ("Check current user", None, "whoami"),
            ("Service inventory", None, "systemctl list-units --type=service --state=running"),
            ("CPU usage", monitoring, "top -bn1 | head -n 8"),
            ("Memory usage", monitoring, "free -h"),
            ("Disk capacity", monitoring, "df -h"),
            ("Network interfaces", monitoring, "ip -brief address"),
            ("System uptime", monitoring, "uptime"),
            ("Listening ports", monitoring, "ss -tuln"),
            ("Recent application logs", monitoring, "journalctl -n 30 --no-pager"),
            ("Container overview", monitoring, "printf 'Selected container: %s\\n' {{container}}"),
            ("Host diagnostics", monitoring, "hostname; date -u"),
            ("Backup inventory", backups, "ls -lah /tmp"),
            ("Deployment preflight", deployments, "printf 'Demo preflight complete\\n'"),
            ("Staging API smoke check", api, "printf 'Demo API health: OK\\n'"),
        ]
        created = 0
        for i, (name, folder_id, command_text) in enumerate(samples):
            server = servers[i % len(servers)]
            if db.scalar(select(ServerCommandProject.id).where(ServerCommandProject.name == name, ServerCommandProject.server_id == server.id)):
                continue
            multi = i == 11
            project = ServerCommandProject(name=name, description="Fictional demo data for testing command folders.", server_id=server.id, folder_id=folder_id, tag_id=tags[i % len(tags)].id, project_type="MSC" if multi else "SSC", working_directory="/tmp")
            db.add(project)
            db.flush()
            steps = [command_text, "printf 'Demo check complete\\n'"] if multi else [command_text]
            commands = []
            for step, text in enumerate(steps):
                command = ServerCommand(project_id=project.id, name=name if not step else "Complete check", command_text=text, timeout_seconds=30 + i * 5, order_index=step, server_id=servers[step].id if multi else None, working_directory="/tmp" if multi else None)
                db.add(command)
                commands.append(command)
            db.flush()
            if i % 4 != 0:
                status = "failed" if i % 5 == 0 else "success"
                started = datetime.now(timezone.utc) - timedelta(minutes=10 + i * 7)
                db.add(ServerCommandRun(project_id=project.id, server_name=server.name, server_address=server.address, working_directory="/tmp", project_type=project.project_type, status=status, started_at=started, finished_at=started + timedelta(seconds=2), command_results=[{"id": c.id, "name": c.name, "command_text": c.command_text, "status": status, "stdout": "Fictional demo output\n", "stderr": "", "exit_code": 1 if status == "failed" else 0, "error_message": "Simulated demo failure" if status == "failed" else ""} for c in commands]))
            created += 1
        db.commit()
        print(f"Created {created} demo command projects. Monitoring contains 9 projects for pagination testing.")


if __name__ == "__main__":
    seed()
