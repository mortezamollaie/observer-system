import unittest

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api.deps import get_authenticated_user, get_db
from app.api.routes.commands.folders import router as folders_router__0
from app.api.routes.commands.projects import router as projects_router__0
from app.api.routes.commands.runs import router as projects_router__2
from app.api.routes.commands.steps import router as projects_router__1
from app.db.base import Base
from app.db.models.commands import ServerCommand, ServerCommandFolder, ServerCommandProject, ServerCommandRun
from app.db.models.servers import MonitoredServer
from app.db.models.users import User


class CommandFolderTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        Base.metadata.create_all(self.engine)
        self.db = Session(self.engine)
        self.db.execute(text("PRAGMA foreign_keys=ON"))
        self.user = User(email="admin@example.test", hashed_password="unused", is_admin=True, is_active=True)
        self.server = MonitoredServer(name="Fake server", address="192.0.2.1")
        self.db.add_all([self.user, self.server])
        self.db.commit()
        app = FastAPI()
        app.include_router(folders_router__0)
        app.include_router(projects_router__0)
        app.include_router(projects_router__1)
        app.include_router(projects_router__2)
        app.dependency_overrides[get_authenticated_user] = lambda: self.user
        app.dependency_overrides[get_db] = lambda: self.db
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        self.db.close()
        self.engine.dispose()

    def folder(self, name, parent=None):
        response = self.client.post("/api/v1/command-folders", json={"name": name, "parent_id": parent})
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["id"]

    def project(self, name, folder=None, project_type="SSC"):
        project = ServerCommandProject(name=name, server_id=self.server.id, working_directory="/tmp", folder_id=folder, project_type=project_type)
        self.db.add(project)
        self.db.flush()
        self.db.add(ServerCommand(project_id=project.id, name="Demo", command_text="printf demo"))
        self.db.commit()
        return project

    def test_nested_folders_and_sibling_name_uniqueness(self):
        root = self.folder("Deployments")
        child = self.folder("Staging", root)
        self.folder("Staging")
        self.assertEqual(self.client.post("/api/v1/command-folders", json={"name": " deployments "}).status_code, 409)
        self.assertEqual(self.client.post("/api/v1/command-folders", json={"name": "STAGING", "parent_id": root}).status_code, 409)
        self.assertEqual(self.client.post("/api/v1/command-folders", json={"name": " ", "parent_id": root}).status_code, 422)
        self.assertEqual(self.client.post("/api/v1/command-folders", json={"name": "Unknown", "parent_id": 9999}).status_code, 404)
        rows = self.client.get("/api/v1/command-folders").json()
        self.assertEqual(next(row for row in rows if row["id"] == child)["parent_id"], root)

    def test_folder_pagination_and_root_are_isolated(self):
        folder = self.folder("Monitoring")
        for i in range(10):
            self.project(f"Check {i}", folder)
        root_project = self.project("Root project")
        page = self.client.get(f"/api/v1/command-projects/page?folder_id={folder}&page=2&page_size=6").json()
        self.assertEqual((page["total"], page["total_pages"], len(page["items"])), (10, 2, 4))
        self.assertTrue(all(item["folder_id"] == folder for item in page["items"]))
        root = self.client.get("/api/v1/command-projects/page?folder_id=0").json()
        self.assertEqual([item["id"] for item in root["items"]], [root_project.id])
        default_page = self.client.get("/api/v1/command-projects/page").json()
        self.assertEqual(default_page["total"], 1)
        self.assertEqual([item["id"] for item in default_page["items"]], [root_project.id])
        self.assertEqual(len(self.client.get("/api/v1/command-projects").json()), 11)
        self.assertEqual(self.client.get("/api/v1/command-projects/page?folder_id=9999").status_code, 404)

    def test_move_supports_both_project_types_and_return_to_root(self):
        folder = self.folder("Operations")
        for kind in ("SSC", "MSC"):
            project = self.project(kind, project_type=kind)
            path = f"/api/v1/command-folders/projects/{project.id}"
            self.assertEqual(self.client.put(path, json={"folder_id": folder}).status_code, 200)
            self.assertEqual(self.db.get(ServerCommandProject, project.id).folder_id, folder)
            self.assertEqual(self.client.put(path, json={"folder_id": 9999}).status_code, 404)
            self.assertEqual(self.client.put(path, json={"folder_id": None}).status_code, 200)
            self.assertIsNone(self.db.get(ServerCommandProject, project.id).folder_id)

    def test_create_projects_directly_in_folder(self):
        folder = self.folder("New commands")
        step = {"name": "Demo", "command_text": "printf demo"}
        single = {"name": "Single", "folder_id": folder, "server_id": self.server.id,
                  "working_directory": "/tmp", "commands": [step]}
        response = self.client.post("/api/v1/command-projects", json=single)
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["folder_id"], folder)
        multi = {"name": "Multiple", "folder_id": folder,
                 "commands": [{**step, "server_id": self.server.id, "working_directory": "/tmp"}]}
        response = self.client.post("/api/v1/command-projects/multi-server", json=multi)
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["folder_id"], folder)
        single["folder_id"] = 9999
        self.assertEqual(self.client.post("/api/v1/command-projects", json=single).status_code, 404)

    def test_rename_keeps_contents_and_rejects_duplicate_or_blank_names(self):
        folder = self.folder("Original")
        child = self.folder("Child", folder)
        project = self.project("Saved command", folder)
        self.folder("Occupied")
        path = f"/api/v1/command-folders/{folder}"
        response = self.client.patch(path, json={"name": " Renamed "})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["name"], "Renamed")
        self.assertEqual(self.db.get(ServerCommandProject, project.id).folder_id, folder)
        self.assertEqual(self.db.get(ServerCommandFolder, child).parent_id, folder)
        self.assertEqual(self.client.patch(path, json={"name": "OCCUPIED"}).status_code, 409)
        self.assertEqual(self.db.get(ServerCommandFolder, folder).name, "Renamed")
        self.assertEqual(self.client.patch(path, json={"name": " "}).status_code, 422)
        self.assertEqual(self.client.patch("/api/v1/command-folders/9999", json={"name": "Missing"}).status_code, 404)

    def test_delete_moves_contents_to_parent_and_preserves_steps_and_history(self):
        parent = self.folder("Parent")
        folder = self.folder("Delete me", parent)
        child = self.folder("Child", folder)
        grandchild = self.folder("Grandchild", child)
        project = self.project("Saved command", folder)
        archived = self.project("Archived command", folder)
        archived.is_archived = True
        nested_project = self.project("Nested command", child)
        run = ServerCommandRun(project_id=project.id, status="success")
        self.db.add(run)
        self.db.commit()
        command_id = self.db.scalar(select(ServerCommand.id).where(ServerCommand.project_id == project.id))
        response = self.client.delete(f"/api/v1/command-folders/{folder}")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["moved_projects"], 2)
        self.assertIsNone(self.db.get(ServerCommandFolder, folder))
        self.assertEqual(project.folder_id, parent)
        self.assertEqual(archived.folder_id, parent)
        self.assertEqual(self.db.get(ServerCommandFolder, child).parent_id, parent)
        self.assertEqual(self.db.get(ServerCommandFolder, grandchild).parent_id, child)
        self.assertEqual(nested_project.folder_id, child)
        self.assertIsNotNone(self.db.get(ServerCommand, command_id))
        self.assertIsNotNone(self.db.get(ServerCommandRun, run.id))

    def test_delete_root_rehomes_contents_and_resolves_child_name_collisions(self):
        folder = self.folder("Delete me")
        self.folder("Child")
        self.folder("Child (2)")
        child = self.folder("Child", folder)
        project = self.project("Preserved", folder)
        response = self.client.delete(f"/api/v1/command-folders/{folder}")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIsNone(project.folder_id)
        self.assertIsNone(self.db.get(ServerCommandFolder, child).parent_id)
        self.assertEqual(self.db.get(ServerCommandFolder, child).name, "Child (3)")
        self.assertEqual(self.client.delete(f"/api/v1/command-folders/{folder}").status_code, 404)

    def test_only_admins_can_rename_or_delete_folders(self):
        folder = self.folder("Protected")
        self.user.is_admin = False
        self.user.feature_permissions = {"commands": ["*"]}
        self.db.commit()
        self.assertEqual(self.client.patch(f"/api/v1/command-folders/{folder}", json={"name": "No"}).status_code, 403)
        self.assertEqual(self.client.delete(f"/api/v1/command-folders/{folder}").status_code, 403)
        self.assertEqual(self.db.get(ServerCommandFolder, folder).name, "Protected")

    def test_permissions_hide_unrelated_folders_but_keep_ancestors(self):
        root = self.folder("Visible ancestor")
        child = self.folder("Visible child", root)
        hidden = self.folder("Hidden")
        allowed = self.project("Allowed", child)
        self.project("Private", hidden)
        self.user.is_admin = False
        self.user.feature_permissions = {"commands": [str(allowed.id)]}
        self.db.commit()
        rows = self.client.get("/api/v1/command-folders").json()
        self.assertEqual({row["id"] for row in rows}, {root, child})
        self.assertEqual(self.client.post("/api/v1/command-folders", json={"name": "Forbidden"}).status_code, 403)
        self.assertEqual(self.client.get(f"/api/v1/command-projects/page?folder_id={hidden}").json()["items"], [])
        self.user.feature_permissions = {"commands": []}
        self.db.commit()
        self.assertEqual(self.client.put(f"/api/v1/command-folders/projects/{allowed.id}", json={"folder_id": None}).status_code, 403)


if __name__ == "__main__":
    unittest.main()

