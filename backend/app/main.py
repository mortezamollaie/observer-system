"""Observer API application: assembles settings checks, database startup, middleware and routers."""

from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.router import api_router
from app.core.config import get_settings
from app.core.middleware import install_middleware
from app.core.startup import validate_startup_settings
from app.db.schema_upgrades import apply_schema_upgrades
from app.db.seed import seed_initial_data
from app.db.session import engine
from app.services.project_pools.deployments import recover_interrupted_project_requests


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = get_settings()
    validate_startup_settings(settings)
    apply_schema_upgrades(engine)
    seed_initial_data(settings)
    recover_interrupted_project_requests()
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    application = FastAPI(
        title="Observer API",
        version="0.1.0",
        description="API foundation for the Observer monitoring workspace.",
        lifespan=lifespan,
        docs_url="/docs" if settings.app_env == "development" else None,
        redoc_url=None,
        openapi_url="/openapi.json" if settings.app_env == "development" else None,
    )
    install_middleware(application, settings)
    application.include_router(api_router)
    return application


app = create_app()
