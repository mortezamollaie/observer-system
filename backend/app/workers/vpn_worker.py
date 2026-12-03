"""Run active sing-box proxy checks and persist each node's latest result."""

import hashlib
import json
import logging
import os
import secrets
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from sqlalchemy import select

from app.core.crypto import decrypt_credential
from app.db.models.vpn import VpnNode
from app.db.session import SessionLocal

CHECK_INTERVAL_SECONDS = 3.0
CHECK_TIMEOUT_MS = 2500
CHECK_URL = "https://www.gstatic.com/generate_204"
logger = logging.getLogger("observer.vpn_worker")


def _request(url: str, secret: str, timeout: float = 3.0) -> bytes:
    request = urllib.request.Request(url, headers={"Authorization": f"Bearer {secret}"})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(request, timeout=timeout) as response:
        return response.read(64 * 1024)


class SingBoxEngine:
    def __init__(self) -> None:
        self.process: subprocess.Popen | None = None
        self.config_path: str | None = None
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as candidate_socket:
            candidate_socket.bind(("127.0.0.1", 0))
            self.port = candidate_socket.getsockname()[1]
        self.secret = secrets.token_urlsafe(32)
        self.fingerprint = ""
        self.proxy_tags: dict[int, str] = {}
        self.outbound_validity: dict[str, bool] = {}

    def outbound_is_valid(self, outbound: dict, check: bool = True) -> bool:
        """Report whether sing-box accepts this outbound on its own.

        Results are cached per configuration. With check=False an unchecked outbound
        counts as valid, so only outbounds already known to be broken are dropped.
        """
        key = hashlib.sha256(json.dumps(outbound, sort_keys=True).encode()).hexdigest()
        if key not in self.outbound_validity and check:
            valid = self._config_is_valid({"log": {"level": "error"}, "outbounds": [{**outbound, "tag": "check"}]})
            if valid is not None:
                self.outbound_validity[key] = valid
        return self.outbound_validity.get(key, True)

    @staticmethod
    def _config_is_valid(config: dict) -> bool | None:
        """Run `sing-box check` on a config; None means the check itself could not run."""
        file_descriptor, path = tempfile.mkstemp(prefix="observer-vpn-check-", suffix=".json", dir="/tmp")
        try:
            os.fchmod(file_descriptor, 0o600)
            with os.fdopen(file_descriptor, "w", encoding="utf-8") as config_file:
                json.dump(config, config_file)
            checked = subprocess.run(
                ["sing-box", "check", "-c", path],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=10,
                check=False,
            )
            return checked.returncode == 0
        except (OSError, subprocess.TimeoutExpired):
            return None
        finally:
            try:
                os.unlink(path)
            except FileNotFoundError:
                pass

    def stop(self) -> None:
        if self.process and self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=2)
        self.process = None
        self.fingerprint = ""
        self.proxy_tags = {}
        if self.config_path:
            try:
                os.unlink(self.config_path)
            except FileNotFoundError:
                pass
            self.config_path = None

    def ensure(self, outbounds: list[tuple[int, dict]]) -> bool:
        if not outbounds:
            self.stop()
            return False

        tagged = []
        next_tags = {}
        for node_id, outbound in outbounds:
            tag = f"node-{node_id}"
            tagged.append({**outbound, "tag": tag})
            next_tags[node_id] = tag
        config = {
            "log": {"level": "error"},
            "experimental": {
                "clash_api": {
                    "external_controller": f"127.0.0.1:{self.port}",
                    "secret": self.secret,
                }
            },
            "outbounds": tagged,
        }
        encoded_config = json.dumps(config, separators=(",", ":"), sort_keys=True)
        next_fingerprint = hashlib.sha256(encoded_config.encode()).hexdigest()
        if self.fingerprint == next_fingerprint and self.process and self.process.poll() is None:
            self.proxy_tags = next_tags
            return True

        self.stop()
        file_descriptor, self.config_path = tempfile.mkstemp(prefix="observer-vpn-", suffix=".json", dir="/tmp")
        try:
            os.fchmod(file_descriptor, 0o600)
            with os.fdopen(file_descriptor, "w", encoding="utf-8") as config_file:
                config_file.write(encoded_config)
            checked = subprocess.run(
                ["sing-box", "check", "-c", self.config_path],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=10,
                check=False,
            )
            if checked.returncode != 0:
                self.stop()
                return False
            self.process = subprocess.Popen(
                ["sing-box", "run", "-c", self.config_path],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                close_fds=True,
            )
        except (OSError, subprocess.TimeoutExpired):
            self.stop()
            return False

        controller = f"http://127.0.0.1:{self.port}/version"
        for _ in range(30):
            if self.process.poll() is not None:
                self.stop()
                return False
            try:
                _request(controller, self.secret, timeout=0.25)
                self.fingerprint = next_fingerprint
                self.proxy_tags = next_tags
                return True
            except (OSError, urllib.error.URLError, urllib.error.HTTPError):
                time.sleep(0.1)
        self.stop()
        return False

    def check_node(self, node_id: int) -> tuple[int | None, str]:
        tag = self.proxy_tags.get(node_id)
        if not tag:
            return None, "Proxy engine unavailable"
        query = urllib.parse.urlencode({"timeout": CHECK_TIMEOUT_MS, "url": CHECK_URL})
        endpoint = f"http://127.0.0.1:{self.port}/proxies/{urllib.parse.quote(tag, safe='')}/delay?{query}"
        try:
            result = json.loads(_request(endpoint, self.secret, timeout=3.0))
            latency = int(result.get("delay"))
            if latency < 0:
                raise ValueError("invalid delay")
            return latency, ""
        except (OSError, ValueError, TypeError, json.JSONDecodeError, urllib.error.URLError, urllib.error.HTTPError):
            return None, "Proxy connection failed"


def _load_nodes() -> list[VpnNode]:
    with SessionLocal() as database:
        return list(database.scalars(select(VpnNode).order_by(VpnNode.id)).all())


def _save_results(results: dict[int, tuple[int | None, str]]) -> None:
    checked_at = datetime.now(timezone.utc)
    with SessionLocal() as database:
        nodes = database.scalars(select(VpnNode).where(VpnNode.id.in_(results))).all()
        for node in nodes:
            latency, error = results[node.id]
            node.status = "online" if latency is not None else "error"
            node.latency_ms = latency
            node.last_checked_at = checked_at
            node.last_error = error
        database.commit()


def _accepted_outbounds(
    engine: SingBoxEngine,
    outbounds: list[tuple[int, dict]],
    results: dict[int, tuple[int | None, str]],
    check: bool,
) -> list[tuple[int, dict]]:
    accepted = []
    for node_id, outbound in outbounds:
        if engine.outbound_is_valid(outbound, check=check):
            accepted.append((node_id, outbound))
        else:
            results[node_id] = (None, "sing-box rejected this proxy configuration")
    return accepted


def check_once(engine: SingBoxEngine) -> None:
    nodes = _load_nodes()
    if not nodes:
        engine.stop()
        return

    outbounds: list[tuple[int, dict]] = []
    results: dict[int, tuple[int | None, str]] = {}
    for node in nodes:
        try:
            outbound = json.loads(decrypt_credential(node.outbound_json_encrypted))
            outbounds.append((node.id, outbound))
        except (ValueError, RuntimeError, TypeError):
            results[node.id] = (None, "Stored proxy configuration is invalid")

    # Every node shares one sing-box config, so a single outbound that sing-box rejects
    # would fail the whole check. Leave out outbounds already known to be invalid, and
    # when the shared config still fails, check each outbound alone and run without the
    # rejected ones.
    outbounds = _accepted_outbounds(engine, outbounds, results, check=False)
    if outbounds and not engine.ensure(outbounds):
        accepted = _accepted_outbounds(engine, outbounds, results, check=True)
        outbounds = accepted if len(accepted) < len(outbounds) and engine.ensure(accepted) else []

    if not outbounds:
        for node in nodes:
            results.setdefault(node.id, (None, "Proxy engine unavailable"))
        _save_results(results)
        return

    with ThreadPoolExecutor(max_workers=min(len(outbounds), 32)) as executor:
        for node_id, result in zip((item[0] for item in outbounds), executor.map(engine.check_node, (item[0] for item in outbounds))):
            results[node_id] = result
    _save_results(results)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    engine = SingBoxEngine()
    logger.info("VPN health worker started")
    try:
        while True:
            started = time.monotonic()
            try:
                check_once(engine)
            except Exception:
                logger.exception("VPN health scan failed")
            time.sleep(max(0.0, CHECK_INTERVAL_SECONDS - (time.monotonic() - started)))
    finally:
        engine.stop()


if __name__ == "__main__":
    main()
