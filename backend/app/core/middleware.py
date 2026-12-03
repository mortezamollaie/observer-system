"""HTTP middleware: trusted hosts, CORS, cookie CSRF protection and API cache headers."""

from urllib.parse import urlsplit

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import JSONResponse

from app.core.config import Settings
from app.core.security import COOKIE_NAME


def origin_matches_frontend(origin: str | None, frontend_origin: str) -> bool:
    """Return whether a request Origin is exactly the configured frontend origin."""
    if not origin:
        return False
    try:
        supplied = urlsplit(origin)
        expected = urlsplit(frontend_origin)
        if (
            supplied.scheme.lower() not in {"http", "https"}
            or expected.scheme.lower() not in {"http", "https"}
            or not supplied.hostname
            or not expected.hostname
            or supplied.username is not None
            or supplied.password is not None
            or supplied.path not in {"", "/"}
            or supplied.query
            or supplied.fragment
            or expected.username is not None
            or expected.password is not None
            or expected.path not in {"", "/"}
            or expected.query
            or expected.fragment
        ):
            return False
        supplied_port = supplied.port or (443 if supplied.scheme.lower() == "https" else 80)
        expected_port = expected.port or (443 if expected.scheme.lower() == "https" else 80)
        return (
            supplied.scheme.lower() == expected.scheme.lower()
            and supplied.hostname.casefold() == expected.hostname.casefold()
            and supplied_port == expected_port
        )
    except ValueError:
        return False


def install_middleware(app: FastAPI, settings: Settings) -> None:
    """Register middleware in a fixed order (the last one added runs first)."""
    frontend_host = urlsplit(settings.frontend_origin).hostname
    trusted_hosts = {"localhost", "127.0.0.1"}
    if frontend_host:
        trusted_hosts.add(frontend_host)

    app.add_middleware(TrustedHostMiddleware, allowed_hosts=sorted(trusted_hosts))
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.frontend_origin],
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.middleware("http")
    async def protect_cookie_authenticated_mutations(request, call_next):
        if (
            request.method in {"POST", "PUT", "PATCH", "DELETE"}
            and request.cookies.get(COOKIE_NAME)
            and not origin_matches_frontend(request.headers.get("origin"), settings.frontend_origin)
        ):
            return JSONResponse(status_code=403, content={"detail": "Invalid request origin"})
        return await call_next(request)

    @app.middleware("http")
    async def disable_api_caching(request, call_next):
        response = await call_next(request)
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
            response.headers["Pragma"] = "no-cache"
        return response
