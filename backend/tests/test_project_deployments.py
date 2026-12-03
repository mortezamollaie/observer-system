import base64
import hashlib
import os
import shlex
import subprocess
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from fastapi import HTTPException

from app.api.routes.project_pools import build_commands, env_file
from app.schemas.project_pools.build_folders import EnvFilePayload
from app.schemas.project_pools.commands import ProjectDeployPayload
from app.services.project_pools import build_remote, deployments, git_source, project_runtime
from app.services.project_pools import dotenv as dotenv_files


def folder(**extra):
    values = dict(id=5, public_id="test-project", status="retained", cleaned_at=None,
                  pulled_at=datetime.now(timezone.utc), server_id=3, repository_id=4,
                  branch_name="main", commit_sha="a" * 40, project_name="app",
                  build_root="/srv/projects", folder_path="/srv/projects/app",
                  env_source_file="old.env.example", env_confirmed_at=None,
                  pull_status="success", pull_log="", pull_attempted_at=None,
                  repository_access_checked_at=None, commands_text="echo deploy",
                  command_steps=[],
                  commands_last_status="success", commands_last_operation="commands",
                  commands_last_run_at=datetime.now(timezone.utc))
    values.update(extra)
    return SimpleNamespace(**values)


class DeploymentApiTests(unittest.TestCase):
    def setUp(self):
        self.folder = folder()
        self.database = Mock()
        self.database.scalar.side_effect = [self.folder, Mock()]
        self.user = SimpleNamespace(id=2, is_admin=True)

    def test_queue_deploy_keeps_saved_commands_and_records_action(self):
        with patch.object(build_commands, "require_server_access"):
            result = build_commands.deploy_existing_project("test-project", ProjectDeployPayload(action="redeploy"), self.user, self.database)
        self.assertEqual(result.last_status, "queued")
        self.assertEqual(result.last_operation, "redeploy")
        self.assertEqual(self.folder.commands_text, "echo deploy")
        run = self.database.add.call_args.args[0]
        self.assertEqual((run.operation, run.deployment_method), ("redeploy", "compose"))
        self.assertNotIn(" down", run.commands)
        self.assertIn("--force-recreate", run.commands)

    def test_duplicate_operations_are_rejected_before_server_access(self):
        for state in ["queued", "running"]:
            with self.subTest(state=state):
                self.folder.commands_last_status = state
                with self.assertRaises(HTTPException) as caught:
                    build_commands.deploy_existing_project("test-project", ProjectDeployPayload(action="update"), self.user, self.database)
                self.assertEqual(caught.exception.status_code, 409)
                self.database.add.assert_not_called()
                self.database.scalar.side_effect = [self.folder, Mock()]

    def test_env_revisions_hash_the_raw_bytes(self):
        raw = b"NAME=caf\xe9\n"
        loaded = dotenv_files.decode_env_output(base64.b64encode(raw).decode("ascii"))
        self.assertEqual(loaded, (raw.decode("utf-8", errors="replace"), hashlib.sha256(raw).hexdigest()))
        self.assertEqual(dotenv_files.decode_env_output("").revision, hashlib.sha256(b"").hexdigest())

    def test_saving_env_requires_the_loaded_revision(self):
        with self.assertRaisesRegex(ValueError, "Reload"):
            dotenv_files.write_remote_dotenv(Mock(), self.folder, "NEW=1", expected_revision=None)

    def test_stale_env_blocks_deployment(self):
        with patch.object(build_commands, "require_server_access"), patch.object(build_commands, "read_remote_dotenv", return_value=dotenv_files.EnvFile("NEW=1\n", "b" * 64)):
            with self.assertRaises(HTTPException) as caught:
                build_commands.deploy_existing_project("test-project", ProjectDeployPayload(action="redeploy", env_revision="a" * 64), self.user, self.database)
        self.assertEqual(caught.exception.status_code, 409)
        self.database.add.assert_not_called()

    def test_save_env_for_running_project_without_original_template(self):
        content = "EXAMPLE_VALUE=changed\n"
        revision = hashlib.sha256(b"old").hexdigest()
        with patch.object(env_file, "require_server_access"), patch.object(env_file, "write_remote_dotenv") as write:
            result = env_file.confirm_project_env_file("test-project", EnvFilePayload(content=content, expected_revision=revision), self.user, self.database)
        write.assert_called_once_with(unittest.mock.ANY, self.folder, content, expected_revision=revision)
        self.assertEqual(result.env_content, "")
        self.assertEqual(result.env_revision, hashlib.sha256(content.encode()).hexdigest())
        self.assertIsNotNone(self.folder.env_confirmed_at)

    def test_env_conflict_does_not_mark_file_saved(self):
        with patch.object(env_file, "require_server_access"), patch.object(env_file, "write_remote_dotenv", side_effect=dotenv_files.EnvRevisionConflict("changed")):
            with self.assertRaises(HTTPException) as caught:
                env_file.confirm_project_env_file("test-project", EnvFilePayload(content="NEW=1"), self.user, self.database)
        self.assertEqual(caught.exception.status_code, 409)
        self.database.commit.assert_not_called()

    def test_env_save_is_blocked_during_deployment(self):
        self.folder.commands_last_status = "queued"
        with patch.object(env_file, "write_remote_dotenv") as write, self.assertRaises(HTTPException):
            env_file.confirm_project_env_file("test-project", EnvFilePayload(content="NEW=1"), self.user, self.database)
        write.assert_not_called()

    def test_server_permission_is_required_before_reading_or_writing_env(self):
        with patch.object(env_file, "require_server_access", side_effect=HTTPException(403, "Denied")), patch.object(env_file, "write_remote_dotenv") as write:
            with self.assertRaises(HTTPException) as caught:
                env_file.confirm_project_env_file("test-project", EnvFilePayload(content="NEW=1"), self.user, self.database)
        self.assertEqual(caught.exception.status_code, 403)
        write.assert_not_called()


class DeploymentExecutionTests(unittest.TestCase):
    def test_redeploy_uses_compose_recreation_without_fetching_git(self):
        with patch.object(deployments, "pull_remote_repository_branch") as pull, patch.object(deployments, "run_remote_project_commands", return_value=(0, "healthy")) as run:
            code, _, _ = deployments.run_project_deployment(Mock(), folder(), "https://example.com/repo.git", "redeploy", "compose", "echo custom")
        pull.assert_not_called()
        self.assertEqual(code, 0)
        self.assertIn("--force-recreate --wait", run.call_args.args[2])
        self.assertNotIn("--renew-anon-volumes", run.call_args.args[2])
        self.assertNotIn("compose down", run.call_args.args[2])
        self.assertIn("com.docker.compose.project.working_dir=$PWD", run.call_args.args[2])

    def test_update_preserves_env_and_keeps_commit_even_if_compose_fails(self):
        project = folder()
        with patch.object(deployments, "pull_remote_repository_branch", return_value=("b" * 40, "Fetched")) as pull, patch.object(deployments, "run_remote_project_commands", return_value=(1, "Build failed")):
            code, output, commit = deployments.run_project_deployment(Mock(), project, "https://example.com/repo.git", "update", "compose", "echo custom")
        self.assertTrue(pull.call_args.kwargs["preserve_dotenv"])
        self.assertEqual((code, commit), (1, "b" * 40))
        self.assertIn("Build failed", output)

    def test_saved_commands_are_used_for_custom_deployment(self):
        with patch.object(deployments, "run_remote_project_commands", return_value=(0, "done")) as run:
            deployments.run_project_deployment(Mock(), folder(), "https://example.com/repo.git", "redeploy", "commands", "./deploy.sh")
        self.assertEqual(run.call_args.args[2], "./deploy.sh")

    def test_worker_persists_completion_without_touching_saved_commands(self):
        project = folder()
        run = SimpleNamespace(status="running", build_folder_id=5, created_by_user_id=2,
                              created_at=project.commands_last_run_at, operation="update", deployment_method="compose", commands="compose up")
        database = Mock()
        database.get.side_effect = [run, project, Mock(), SimpleNamespace(url="https://example.com/repo.git"), SimpleNamespace(is_active=True)]
        session = Mock()
        session.__enter__ = Mock(return_value=database)
        session.__exit__ = Mock(return_value=False)
        with patch.object(deployments, "SessionLocal", return_value=session), patch.object(deployments, "require_server_access"), patch.object(deployments, "run_project_deployment", return_value=(0, "Done", "b" * 40)), patch.object(deployments, "detect_remote_project_ports", return_value=([], "")):
            deployments.execute_project_deployment(1)
        self.assertEqual((run.status, project.commands_last_status), ("success", "success"))
        self.assertEqual(project.commit_sha, "b" * 40)
        self.assertEqual(project.commands_text, "echo deploy")
        database.commit.assert_called_once()


@unittest.skipUnless(os.name == "posix", "Remote shell tests run in the Linux backend test container")
class EnvironmentFileShellTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.target = self.root / "app"
        self.target.mkdir()
        (self.target / build_remote.FOLDER_MARKER).write_text("test-project")
        self.project = folder(build_root=str(self.root), folder_path=str(self.target))
        self.environment = os.environ.copy()
        self.environment["PATH"] = f"{self.root}:{self.environment['PATH']}"

    def execute(self, client, script, **kwargs):
        if "FAKE_GIT" in self.environment:
            # The backend's /tmp is intentionally noexec; invoke the fixture
            # through sh and exercise the helper's no-timeout fallback.
            script = f'git() {{ sh {shlex.quote(self.environment["FAKE_GIT"])} "$@"; }}\n' + script
            script = script.replace("if command -v timeout >/dev/null 2>&1; then", "if false; then")
        result = subprocess.run(["sh"], input=script, text=True, capture_output=True, env=self.environment)
        if result.returncode:
            raise RuntimeError(result.stderr or result.stdout)
        return result.stdout

    def test_env_write_is_atomic_and_stale_version_keeps_original(self):
        dotenv = self.target / ".env"
        dotenv.write_text("EXAMPLE=original\n")
        original = hashlib.sha256(dotenv.read_bytes()).hexdigest()
        with patch.object(dotenv_files, "connect_build_server", return_value=Mock()), patch.object(dotenv_files, "run_build_script", side_effect=self.execute):
            dotenv_files.write_remote_dotenv(Mock(), self.project, "EXAMPLE=updated\n", expected_revision=original)
            with self.assertRaises(dotenv_files.EnvRevisionConflict):
                dotenv_files.write_remote_dotenv(Mock(), self.project, "EXAMPLE=lost\n", expected_revision=original)
        self.assertEqual(dotenv.read_text(), "EXAMPLE=updated\n")
        self.assertEqual(dotenv.stat().st_mode & 0o777, 0o600)

    def test_env_files_that_are_not_utf8_can_be_saved_after_reading(self):
        dotenv = self.target / ".env"
        dotenv.write_bytes(b"NAME=caf\xe9\n")
        with patch.object(dotenv_files, "connect_build_server", return_value=Mock()), patch.object(dotenv_files, "run_build_script", side_effect=self.execute):
            loaded = dotenv_files.read_remote_dotenv(Mock(), self.project)
            dotenv_files.write_remote_dotenv(Mock(), self.project, "NAME=cafe\n", expected_revision=loaded.revision)
        self.assertEqual(loaded.content, "NAME=caf�\n")
        self.assertEqual(dotenv.read_text(), "NAME=cafe\n")

    def test_compose_shell_reuses_existing_project_and_keeps_env(self):
        (self.target / "compose.yaml").write_text("services: {}\n")
        dotenv = self.target / ".env"
        dotenv.write_text("EXAMPLE=kept\n")
        log = self.root / "docker-arguments"
        prefix = f'''docker() {{
  printf '%s\\n' "$*" >> {shlex.quote(str(log))}
  case "$1" in ps) echo fixture-container ;; inspect) echo existing-stack ;; esac
  return 0
}}
'''
        def execute(client, script, **kwargs):
            return self.execute(client, prefix + script, **kwargs)
        with patch.object(project_runtime, "connect_build_server", return_value=Mock()), patch.object(project_runtime, "run_build_script", side_effect=execute):
            code, _ = project_runtime.run_remote_project_commands(Mock(), self.project, deployments.COMPOSE_DEPLOY_COMMANDS)
        self.assertEqual(code, 0)
        self.assertIn(f"compose --project-directory {self.target} --project-name existing-stack up -d --build --force-recreate --wait --wait-timeout 120", log.read_text())
        self.assertNotIn(" down", log.read_text())
        self.assertEqual(dotenv.read_text(), "EXAMPLE=kept\n")

    def test_update_restores_env_after_success_and_checkout_failure(self):
        git = self.root / "git"
        git.write_text('''#!/bin/sh
if [ "$1" = check-ref-format ]; then exit 0; fi
target=$2; shift 2
case "$1" in
  rev-parse) if [ "$2" = HEAD ]; then printf '%040d\\n' 1; else echo true; fi ;;
  remote) echo https://example.com/repo.git ;;
  fetch) echo fetched ;;
  checkout) printf 'EXAMPLE=repository-value\\n' > "$target/.env"; [ "${CHECKOUT_FAIL:-0}" = 0 ] ;;
esac
''')
        git.chmod(0o755)
        self.environment["FAKE_GIT"] = str(git)
        dotenv = self.target / ".env"
        for failure in ["0", "1"]:
            with self.subTest(checkout_failure=failure):
                dotenv.write_text("EXAMPLE=saved-secret-value\n")
                self.environment["CHECKOUT_FAIL"] = failure
                with patch.object(git_source, "connect_build_server", return_value=Mock()), patch.object(git_source, "run_build_script", side_effect=self.execute):
                    if failure == "1":
                        with self.assertRaises(git_source.GitPullError) as caught:
                            git_source.pull_remote_repository_branch(Mock(), self.project, "https://example.com/repo.git", "main", preserve_dotenv=True)
                        self.assertNotIn("saved-secret-value", caught.exception.log)
                    else:
                        _, log = git_source.pull_remote_repository_branch(Mock(), self.project, "https://example.com/repo.git", "main", preserve_dotenv=True)
                        self.assertNotIn("saved-secret-value", log)
                self.assertEqual(dotenv.read_text(), "EXAMPLE=saved-secret-value\n")


if __name__ == "__main__":
    unittest.main()
