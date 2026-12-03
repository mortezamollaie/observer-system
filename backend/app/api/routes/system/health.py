"""Health check and non-sensitive runtime configuration endpoints."""

from fastapi import APIRouter, Depends

from app.api.deps import get_current_user
from app.core.config import get_settings
from app.db.models.users import User

router = APIRouter()


@router.get("/health", tags=["system"])
def health_check() -> dict[str, str]:
    """Container health endpoint."""
    return {"status": "ok"}


@router.get("/api/v1/config/s3", tags=["configuration"])
def s3_configuration(_: User = Depends(get_current_user)) -> dict[str, str | bool]:
    """Expose only non-sensitive S3 setup state for the future settings page."""
    settings = get_settings()
    return {
        "bucket": settings.s3_bucket,
        "region": settings.s3_region,
        "endpointConfigured": bool(settings.s3_endpoint_url),
        "credentialsConfigured": bool(
            settings.s3_access_key_id and settings.s3_secret_access_key
        ),
    }
