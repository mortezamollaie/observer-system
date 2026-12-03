"""Safe outbound delivery for configured HTTPS webhooks."""

from __future__ import annotations

import http.client
import ipaddress
import socket
import ssl
from dataclasses import dataclass
from urllib.parse import quote, urlsplit


@dataclass(frozen=True)
class WebhookTarget:
    hostname: str
    host_header: str
    request_target: str


def validate_webhook_url(value: str) -> str:
    """Reject malformed or non-HTTPS webhook endpoints before they are stored."""
    if not value or value != value.strip() or any(ord(char) < 32 or ord(char) == 127 for char in value):
        raise ValueError("Webhook URL must be a valid public HTTPS endpoint")
    try:
        parsed = urlsplit(value)
        port = parsed.port
    except ValueError:
        raise ValueError("Webhook URL must be a valid public HTTPS endpoint") from None
    if (
        parsed.scheme.lower() != "https"
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.fragment
        or (port is not None and port != 443)
        or "%" in parsed.hostname
    ):
        raise ValueError("Webhook URL must be a valid public HTTPS endpoint")

    hostname = parsed.hostname
    try:
        address = ipaddress.ip_address(hostname)
    except ValueError:
        try:
            hostname = hostname.encode("idna").decode("ascii").lower()
        except UnicodeError:
            raise ValueError("Webhook URL must be a valid public HTTPS endpoint") from None
        labels = hostname.split(".")
        if hostname.endswith(".") or len(labels) < 2 or not hostname or len(hostname) > 253 or any(
            not label
            or len(label) > 63
            or label.startswith("-")
            or label.endswith("-")
            or not all(char.isalnum() or char == "-" for char in label)
            for label in labels
        ):
            raise ValueError("Webhook URL must be a valid public HTTPS endpoint")
    else:
        if not address.is_global:
            raise ValueError("Webhook URL must be a valid public HTTPS endpoint")

    return value


def _target(value: str) -> WebhookTarget:
    validate_webhook_url(value)
    parsed = urlsplit(value)
    hostname = parsed.hostname or ""
    try:
        address = ipaddress.ip_address(hostname)
    except ValueError:
        hostname = hostname.encode("idna").decode("ascii").lower()
        host_header = hostname
    else:
        host_header = f"[{hostname}]" if address.version == 6 else hostname
    path = quote(parsed.path or "/", safe="/%:@!$&'()*+,;=-._~")
    query = quote(parsed.query, safe="/?&=:@!$'()*+,;%-._~[]")
    request_target = path + (f"?{query}" if query else "")
    return WebhookTarget(hostname=hostname, host_header=host_header, request_target=request_target)


def _public_addresses(hostname: str) -> list[str]:
    try:
        records = socket.getaddrinfo(hostname, 443, type=socket.SOCK_STREAM)
    except OSError:
        raise OSError("Webhook hostname could not be resolved") from None
    addresses: list[str] = []
    for record in records:
        raw_address = record[4][0].split("%", 1)[0]
        address = ipaddress.ip_address(raw_address)
        mapped = address.ipv4_mapped if isinstance(address, ipaddress.IPv6Address) else None
        if not address.is_global or (mapped is not None and not mapped.is_global):
            raise ValueError("Webhook hostname resolves to a non-public address")
        normalized = str(address)
        if normalized not in addresses:
            addresses.append(normalized)
    if not addresses:
        raise OSError("Webhook hostname has no addresses")
    return addresses


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, hostname: str, address: str, timeout: float) -> None:
        super().__init__(hostname, port=443, timeout=timeout, context=ssl.create_default_context())
        self.address = address

    def connect(self) -> None:
        raw_socket = socket.create_connection((self.address, self.port), self.timeout, self.source_address)
        try:
            self.sock = self._context.wrap_socket(raw_socket, server_hostname=self.host)
        except Exception:
            raw_socket.close()
            raise


def post_webhook(value: str, body: bytes, timeout: float = 5) -> bool:
    """POST without redirects, through a validated public IP pinned for this request."""
    target = _target(value)
    address = _public_addresses(target.hostname)[0]
    connection = _PinnedHTTPSConnection(target.hostname, address, timeout)
    try:
        connection.request(
            "POST",
            target.request_target,
            body=body,
            headers={"Host": target.host_header, "Content-Type": "application/json"},
        )
        response = connection.getresponse()
        response.read(16_384)
        return 200 <= response.status < 300
    finally:
        connection.close()
