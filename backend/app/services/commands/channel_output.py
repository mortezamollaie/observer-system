"""Reading a remote command's output with size limits, timeouts and stop requests."""

import logging
import time

from paramiko.common import cMSG_CHANNEL_REQUEST
from paramiko.message import Message

logger = logging.getLogger(__name__)


_MAX_CAPTURE_BYTES = 16_000


# After TERM, `timeout` on the server kills the command's process group within 10 seconds.
_STOP_GRACE_SECONDS = 12.0


def send_channel_signal(channel, signal_name: str) -> None:
    """Send an SSH "signal" request (RFC 4254 6.9); paramiko has no public method for it."""
    message = Message()
    message.add_byte(cMSG_CHANNEL_REQUEST)
    message.add_int(channel.remote_chanid)
    message.add_string("signal")
    message.add_boolean(False)
    message.add_string(signal_name)
    channel.transport._send_user_message(message)


def _append_limited(buffer: bytearray, chunk: bytes) -> bool:
    remaining = _MAX_CAPTURE_BYTES - len(buffer)
    if remaining > 0:
        buffer.extend(chunk[:remaining])
    return len(chunk) > max(remaining, 0)


class CommandRunCancelled(Exception):
    def __init__(self, stdout: str = "", stderr: str = "", truncated: bool = False):
        super().__init__("Command run stopped by a user")
        self.stdout = stdout
        self.stderr = stderr
        self.truncated = truncated


def read_channel_output(
    channel,
    timeout_seconds: int,
    on_output=None,
    should_stop=None,
) -> tuple[int, str, str, bool]:
    stdout = bytearray()
    stderr = bytearray()
    truncated = False
    deadline = time.monotonic() + timeout_seconds
    last_output_update = 0.0
    last_stop_check = 0.0

    def receive_available() -> bool:
        nonlocal truncated
        received = False
        while channel.recv_ready():
            chunk = channel.recv(8192)
            truncated = _append_limited(stdout, chunk) or truncated
            received = True
        while channel.recv_stderr_ready():
            chunk = channel.recv_stderr(8192)
            truncated = _append_limited(stderr, chunk) or truncated
            received = True
        return received

    def publish_output() -> None:
        if on_output:
            on_output(
                stdout.decode("utf-8", errors="replace"),
                stderr.decode("utf-8", errors="replace"),
                truncated,
            )

    while not channel.exit_status_ready():
        now = time.monotonic()
        if should_stop and now - last_stop_check >= 0.5:
            last_stop_check = now
            if should_stop():
                signal_sent = False
                try:
                    send_channel_signal(channel, "TERM")
                    signal_sent = True
                except Exception:
                    logger.debug("Unable to send TERM to stopped command channel")
                stop_deadline = time.monotonic() + (_STOP_GRACE_SECONDS if signal_sent else 0.0)
                while signal_sent and not channel.exit_status_ready() and time.monotonic() < stop_deadline:
                    received = receive_available()
                    if received:
                        publish_output()
                    else:
                        time.sleep(0.05)
                if not channel.exit_status_ready():
                    try:
                        send_channel_signal(channel, "KILL")
                    except Exception:
                        logger.debug("Unable to send KILL to stopped command channel")
                    channel.close()
                receive_available()
                publish_output()
                raise CommandRunCancelled(
                    stdout.decode("utf-8", errors="replace"),
                    stderr.decode("utf-8", errors="replace"),
                    truncated,
                )
        if now >= deadline:
            channel.close()
            raise TimeoutError("Remote command timed out")
        received = receive_available()
        if received and on_output and now - last_output_update >= 0.5:
            publish_output()
            last_output_update = now
        if not received:
            time.sleep(0.05)

    while channel.recv_ready():
        chunk = channel.recv(8192)
        truncated = _append_limited(stdout, chunk) or truncated
    while channel.recv_stderr_ready():
        chunk = channel.recv_stderr(8192)
        truncated = _append_limited(stderr, chunk) or truncated
    if on_output:
        on_output(
            stdout.decode("utf-8", errors="replace"),
            stderr.decode("utf-8", errors="replace"),
            truncated,
        )
    return (
        channel.recv_exit_status(),
        stdout.decode("utf-8", errors="replace"),
        stderr.decode("utf-8", errors="replace"),
        truncated,
    )
