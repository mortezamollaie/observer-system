import shutil
import subprocess
import time
import unittest

from app.services.servers.remote_shell import time_limited_command


class RemoteTimeLimitTests(unittest.TestCase):
    def setUp(self):
        if not shutil.which("sh") or not shutil.which("timeout"):
            self.skipTest("POSIX sh and timeout are required to run limited commands")

    def _run(self, command, seconds, stdin=None):
        started = time.monotonic()
        result = subprocess.run(
            ["sh", "-c", time_limited_command(command, seconds)],
            input=stdin, capture_output=True, text=True, timeout=30,
        )
        return result, time.monotonic() - started

    def test_commands_keep_their_output_and_exit_status(self):
        result, _ = self._run("NAME=web; echo \"$NAME\"; exit 3", 5)
        self.assertEqual((result.returncode, result.stdout), (3, "web\n"))

    def test_the_server_stops_commands_and_their_children_at_the_limit(self):
        result, elapsed = self._run("sh -c 'sleep 30' & sleep 30", 1)
        self.assertEqual(result.returncode, 124)
        self.assertLess(elapsed, 10)

    def test_scripts_read_from_stdin_still_run(self):
        result, _ = self._run("sh -s", 5, stdin="echo from-stdin\n")
        self.assertEqual(result.stdout, "from-stdin\n")


if __name__ == "__main__":
    unittest.main()
