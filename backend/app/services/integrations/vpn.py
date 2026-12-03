"""VPN share-link parsing and safe subscription downloads."""

import base64
import binascii
import http.client
import ipaddress
import json
import socket
import ssl
from urllib.parse import parse_qs, unquote, urljoin, urlsplit

MAX_SUBSCRIPTION_BYTES = 2 * 1024 * 1024


MAX_NODES_PER_IMPORT = 200


SUPPORTED_SCHEMES = {"vless", "vmess", "trojan", "ss", "shadowsocks", "hysteria2", "hy2", "tuic", "socks", "socks5", "http"}


SUPPORTED_TRANSPORTS = {"tcp", "ws", "grpc", "httpupgrade", "http", "quic"}


class VpnImportError(ValueError):
    """An import error that is safe to return to the UI."""


def _safe_host(host: str) -> str:
    if not host or len(host) > 253:
        raise VpnImportError("A configuration contains an invalid server address.")
    try:
        addresses = [ipaddress.ip_address(host)] if _is_ip_address(host) else [
            ipaddress.ip_address(item[4][0])
            for item in socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
        ]
    except (OSError, ValueError):
        raise VpnImportError("A configuration server could not be resolved.") from None
    if not addresses or any(not address.is_global for address in addresses):
        raise VpnImportError("VPN servers must resolve to public IP addresses.")
    return str(addresses[0])


def _is_ip_address(value: str) -> bool:
    try:
        ipaddress.ip_address(value)
        return True
    except ValueError:
        return False


def _decode_b64(value: str) -> str:
    normalized = "".join(value.split()).replace("-", "+").replace("_", "/")
    normalized += "=" * (-len(normalized) % 4)
    try:
        return base64.b64decode(normalized, validate=True).decode("utf-8-sig").strip()
    except (binascii.Error, UnicodeDecodeError, ValueError):
        raise VpnImportError("The subscription content is not a supported share-link list.") from None


def _port(value: object) -> int:
    try:
        port = int(value)
    except (TypeError, ValueError):
        raise VpnImportError("A configuration contains an invalid server port.") from None
    if not 1 <= port <= 65535:
        raise VpnImportError("A configuration contains an invalid server port.")
    return port


def _query(uri: str) -> dict[str, list[str]]:
    return parse_qs(urlsplit(uri).query, keep_blank_values=True)


def _first(values: dict[str, list[str]], *names: str, default: str = "") -> str:
    for name in names:
        value = values.get(name)
        if value:
            return value[0]
    return default


def _truthy(value: str) -> bool:
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _tls(params: dict[str, list[str]], host: str, enabled: bool = True) -> dict | None:
    security = _first(params, "security", default="tls" if enabled else "none").lower()
    if security in {"", "none"}:
        return None
    if security not in {"tls", "reality"}:
        raise VpnImportError(f"The {security} TLS mode is not supported.")
    tls: dict = {"enabled": True, "server_name": _first(params, "sni", "peer", default=host)}
    alpn = _first(params, "alpn")
    if alpn:
        tls["alpn"] = [part for part in alpn.split(",") if part]
    fingerprint = _first(params, "fp", "fingerprint")
    if fingerprint:
        tls["utls"] = {"enabled": True, "fingerprint": fingerprint}
    if _truthy(_first(params, "allowInsecure", "insecure", "skip-cert-verify")):
        tls["insecure"] = True
    if security == "reality":
        public_key = _first(params, "pbk", "public_key")
        if not public_key:
            raise VpnImportError("A Reality configuration is missing its public key.")
        tls["reality"] = {
            "enabled": True,
            "public_key": public_key,
            "short_id": _first(params, "sid", "short_id"),
        }
    return tls


def _transport(params: dict[str, list[str]], host: str, network: str = "tcp") -> dict | None:
    network = (network or "tcp").lower()
    if network == "tcp":
        return None
    if network not in SUPPORTED_TRANSPORTS:
        raise VpnImportError(f"The {network} transport is not supported yet.")
    transport: dict = {"type": network}
    path = _first(params, "path", "serviceName", "service_name")
    if path:
        transport["path" if network != "grpc" else "service_name"] = path
    transport_host = _first(params, "host", "authority")
    if transport_host:
        if network == "ws":
            transport["headers"] = {"Host": transport_host}
        elif network == "http":
            transport["host"] = [part for part in transport_host.split(",") if part]
        elif network == "httpupgrade":
            transport["host"] = transport_host
    elif network == "ws":
        transport["headers"] = {"Host": host}
    return transport


def _name(value: str, protocol: str, host: str, port: int) -> str:
    clean = "".join(character for character in value if character.isprintable()).strip()
    return (clean or f"{protocol.upper()} · {host}:{port}")[:160]


def parse_share_link(uri: str) -> dict:
    uri = uri.strip()
    parsed = urlsplit(uri)
    scheme = parsed.scheme.lower()
    if scheme not in SUPPORTED_SCHEMES:
        raise VpnImportError("Supported links include VLESS, VMess, Trojan, Shadowsocks, Hysteria2, TUIC, SOCKS, and HTTP.")

    if scheme == "vmess":
        data = json.loads(_decode_b64(parsed.netloc or parsed.path))
        if not isinstance(data, dict):
            raise VpnImportError("The VMess link does not contain a valid configuration.")
        host = str(data.get("add", "")).strip()
        port = _port(data.get("port"))
        protocol = "vmess"
        outbound = {
            "type": protocol,
            "server": _safe_host(host),
            "server_port": port,
            "uuid": str(data.get("id", "")),
            "security": str(data.get("scy") or "auto"),
            "alter_id": int(data.get("aid") or 0),
        }
        params = {key: [str(value)] for key, value in data.items() if value is not None}
        if str(data.get("tls", "")).lower() in {"tls", "true", "1"}:
            outbound["tls"] = _tls(params, host, enabled=True)
        transport = _transport(params, host, str(data.get("net") or "tcp"))
        if transport:
            outbound["transport"] = transport
        name = str(data.get("ps") or unquote(parsed.fragment))
    else:
        params = _query(uri)
        host = parsed.hostname or ""
        port = _port(parsed.port) if parsed.port is not None else None
        username = unquote(parsed.username or "")
        password = unquote(parsed.password or "")

        if scheme == "vless":
            protocol = "vless"
            outbound = {"type": protocol, "server": _safe_host(host), "server_port": port, "uuid": username}
            flow = _first(params, "flow")
            if flow:
                outbound["flow"] = flow
            tls = _tls(params, host, enabled=False)
            if tls:
                outbound["tls"] = tls
            transport = _transport(params, host, _first(params, "type", default="tcp"))
            if transport:
                outbound["transport"] = transport
        elif scheme == "trojan":
            protocol = "trojan"
            outbound = {"type": protocol, "server": _safe_host(host), "server_port": port, "password": username}
            outbound["tls"] = _tls(params, host, enabled=True) or {"enabled": True, "server_name": host}
            transport = _transport(params, host, _first(params, "type", default="tcp"))
            if transport:
                outbound["transport"] = transport
        elif scheme in {"ss", "shadowsocks"}:
            protocol = "shadowsocks"
            if _first(params, "plugin"):
                raise VpnImportError("Shadowsocks plugin links are not supported yet.")
            if "@" not in parsed.netloc:
                encoded = uri.split("://", 1)[1].partition("#")[0]
                decoded = _decode_b64(encoded)
                endpoint = urlsplit("//" + decoded)
                host = endpoint.hostname or ""
                port = _port(endpoint.port)
                username = unquote(endpoint.username or "")
                password = unquote(endpoint.password or "")
                auth = f"{username}:{password}" if password else username
            else:
                port = _port(port)
                auth = f"{username}:{password}" if password else username
            if auth and ":" not in auth:
                try:
                    auth = _decode_b64(auth)
                except VpnImportError:
                    pass
            if "@" in auth:
                auth, endpoint = auth.rsplit("@", 1)
                endpoint_parts = urlsplit("//" + endpoint)
                host = endpoint_parts.hostname or ""
                port = _port(endpoint_parts.port)
            method, separator, secret = auth.partition(":")
            if not separator or not method or not secret:
                raise VpnImportError("The Shadowsocks link is missing its method or password.")
            outbound = {"type": protocol, "server": _safe_host(host), "server_port": port, "method": method, "password": secret}
        elif scheme in {"hysteria2", "hy2"}:
            protocol = "hysteria2"
            outbound = {"type": protocol, "server": _safe_host(host), "server_port": port, "password": username or password}
            outbound["tls"] = _tls(params, host, enabled=True) or {"enabled": True, "server_name": host}
            obfs = _first(params, "obfs")
            if obfs:
                outbound["obfs"] = {"type": obfs, "password": _first(params, "obfs-password", "obfs_password")}
        elif scheme == "tuic":
            protocol = "tuic"
            outbound = {"type": protocol, "server": _safe_host(host), "server_port": port, "uuid": username, "password": password}
            outbound["tls"] = _tls(params, host, enabled=True) or {"enabled": True, "server_name": host}
            for key in ("congestion_control", "udp_relay_mode"):
                value = _first(params, key)
                if value:
                    outbound[key] = value
        else:
            protocol = "socks" if scheme in {"socks", "socks5"} else "http"
            outbound = {"type": protocol, "server": _safe_host(host), "server_port": _port(port)}
            if username:
                outbound["username"] = username
                outbound["password"] = password
            if _first(params, "tls") and _truthy(_first(params, "tls")):
                outbound["tls"] = _tls(params, host, enabled=True)
        name = unquote(parsed.fragment)

    if not outbound.get("server") or not outbound.get("server_port"):
        raise VpnImportError("A configuration is missing its server address or port.")
    if scheme == "vmess" and not outbound.get("uuid"):
        raise VpnImportError("The VMess link is missing its user ID.")
    if scheme == "vless" and not outbound.get("uuid"):
        raise VpnImportError("The VLESS link is missing its user ID.")
    return {
        "name": _name(name, protocol, host, port),
        "protocol": protocol,
        "server_host": host,
        "server_port": port,
        "outbound": outbound,
    }


def parse_subscription_content(content: str) -> list[dict]:
    text = content.lstrip("\ufeff").strip()
    if len(text.encode("utf-8")) > MAX_SUBSCRIPTION_BYTES:
        raise VpnImportError("The subscription is too large to import.")
    if not any(f"{scheme}://" in text.lower() for scheme in SUPPORTED_SCHEMES):
        text = _decode_b64(text)
    links = [line.strip() for line in text.splitlines() if line.strip() and not line.strip().startswith("#")]
    if not links or len(links) > MAX_NODES_PER_IMPORT:
        raise VpnImportError("The import must contain between 1 and 200 supported links.")
    return [parse_share_link(link) for link in links]


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    """Connect to a pre-validated address while retaining hostname TLS checks."""

    def __init__(self, host: str, port: int, pinned_ip: str):
        super().__init__(host, port, timeout=10, context=ssl.create_default_context())
        self.pinned_ip = pinned_ip

    def connect(self) -> None:
        sock = socket.create_connection((self.pinned_ip, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)
        if self._tunnel_host:
            self._tunnel()


def fetch_subscription(url: str, redirect_count: int = 0) -> str:
    if len(url) > 4096:
        raise VpnImportError("The subscription URL is too long.")
    parsed = urlsplit(url.strip())
    if parsed.scheme.lower() != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.fragment:
        raise VpnImportError("Enter an HTTPS subscription URL without embedded credentials or a fragment.")
    try:
        port = parsed.port or 443
    except ValueError:
        raise VpnImportError("The subscription URL has an invalid port.") from None
    if not 1 <= port <= 65535:
        raise VpnImportError("The subscription URL has an invalid port.")
    host = parsed.hostname
    pinned_ip = _safe_host(host)
    path = parsed.path or "/"
    if parsed.query:
        path += "?" + parsed.query
    authority = f"[{host}]" if ":" in host else host
    if port != 443:
        authority += f":{port}"
    connection = _PinnedHTTPSConnection(host, port, pinned_ip)
    try:
        connection.request("GET", path, headers={"Host": authority, "Accept": "text/plain, application/octet-stream, */*", "User-Agent": "Observer-VPN-import/1.0"})
        response = connection.getresponse()
        if response.status in {301, 302, 303, 307, 308}:
            location = response.getheader("Location")
            if not location or redirect_count >= 3:
                raise VpnImportError("The subscription server returned an invalid redirect.")
            redirected_url = urljoin(url, location)
            connection.close()
            return fetch_subscription(redirected_url, redirect_count + 1)
        if response.status != 200:
            raise VpnImportError("The subscription server did not return a successful response.")
        content = response.read(MAX_SUBSCRIPTION_BYTES + 1)
        if len(content) > MAX_SUBSCRIPTION_BYTES:
            raise VpnImportError("The subscription is too large to import.")
        return content.decode("utf-8-sig")
    except VpnImportError:
        raise
    except (OSError, http.client.HTTPException, ssl.SSLError):
        raise VpnImportError("Observer could not securely retrieve this subscription.") from None
    finally:
        connection.close()
