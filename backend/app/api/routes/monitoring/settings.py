"""Monitoring interval, SMS provider settings and worker job status."""

import hashlib

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.core.config import get_settings
from app.core.crypto import decrypt_credential, encrypt_credential
from app.db.models.monitoring import MonitoringSettings, SmsDeliveryLog, SmsProviderSettings, WorkerJobStatus
from app.db.models.servers import MonitoredServer
from app.db.models.users import User
from app.schemas.settings import MonitoringSettingsUpdate, SmsPatternTest, SmsProviderSettingsUpdate
from app.services.monitoring.sms_providers import build_pattern_parameters, send_pattern
from app.services.monitoring.worker_jobs import worker_job_catalog

router = APIRouter(prefix="/api/v1/settings", tags=["settings"])


def _sms_provider_response(row: SmsProviderSettings | None) -> dict:
    return {
        "provider": row.provider if row else "smsir",
        "api_key_configured": bool(row and row.api_key_encrypted),
        "template_id": row.template_id if row else None,
        "server_parameter_name": row.server_parameter_name if row else "server",
        "item_parameter_name": row.item_parameter_name if row else "item",
        "value_parameter_name": row.value_parameter_name if row else "value",
        "updated_at": row.updated_at.isoformat() if row and row.updated_at else None,
    }


@router.get("/sms")
def read_sms_settings(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    return _sms_provider_response(database.get(SmsProviderSettings, 1))


@router.put("/sms")
def update_sms_settings(
    payload: SmsProviderSettingsUpdate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    names = [payload.server_parameter_name, payload.item_parameter_name, payload.value_parameter_name]
    if len(set(names)) != len(names):
        raise HTTPException(status_code=422, detail="Each SMS.ir pattern field must have a different key")
    if payload.clear_api_key and payload.api_key:
        raise HTTPException(status_code=422, detail="Choose a new API key or clear the stored key")

    row = database.get(SmsProviderSettings, 1)
    if row is None:
        row = SmsProviderSettings(id=1, provider="smsir")
        database.add(row)
    row.provider = "smsir"
    row.template_id = payload.template_id
    row.server_parameter_name = payload.server_parameter_name
    row.item_parameter_name = payload.item_parameter_name
    row.value_parameter_name = payload.value_parameter_name
    if payload.clear_api_key:
        row.api_key_encrypted = ""
        row.api_key_hash = ""
    elif payload.api_key:
        row.api_key_encrypted = encrypt_credential(payload.api_key)
        row.api_key_hash = hashlib.sha256(payload.api_key.encode("utf-8")).hexdigest()
    database.commit()
    database.refresh(row)
    return _sms_provider_response(row)


@router.post("/sms/test")
def test_sms_settings(
    payload: SmsPatternTest,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, bool | str]:
    names = [payload.server_parameter_name, payload.item_parameter_name, payload.value_parameter_name]
    if len(set(names)) != len(names):
        raise HTTPException(status_code=422, detail="Each SMS.ir pattern field must have a different key")

    settings_row = database.get(SmsProviderSettings, 1)
    api_key = payload.api_key
    if not api_key and settings_row and settings_row.api_key_encrypted:
        try:
            api_key = decrypt_credential(settings_row.api_key_encrypted)
        except RuntimeError as error:
            raise HTTPException(
                status_code=409,
                detail="The saved SMS.ir API key cannot be read. Enter it again and save the settings.",
            ) from error
    if not api_key:
        raise HTTPException(
            status_code=409,
            detail="Enter an SMS.ir API key or save one in Settings before testing the pattern",
        )

    send_result = send_pattern(
        "smsir",
        api_key,
        payload.mobile,
        payload.template_id,
        build_pattern_parameters(
            payload.server_parameter_name,
            payload.item_parameter_name,
            payload.value_parameter_name,
            "Observer test server",
            "CPU",
            "85%",
        ),
    )
    accepted = send_result.accepted
    database.add(SmsDeliveryLog(
        server_name="SMS.ir test",
        provider="smsir",
        message_type="test",
        metric="test",
        recipient_last4=payload.mobile[-4:],
        status="accepted" if accepted else "failed",
        detail="Accepted by SMS provider." if accepted else "SMS.ir rejected the request.",
        provider_response=send_result.response,
    ))
    database.commit()
    if not accepted:
        raise HTTPException(
            status_code=502,
            detail="SMS.ir did not accept the test request. Check the API key, pattern ID, parameter names, recipient, and account balance.",
        )
    return {"success": True, "message": "SMS.ir accepted the test message request."}


def get_or_create_monitoring_settings(database: Session) -> MonitoringSettings:
    row = database.get(MonitoringSettings, 1)
    if row is None:
        row = MonitoringSettings(
            id=1,
            server_check_interval_minutes=get_settings().server_check_interval_minutes,
        )
        database.add(row)
        database.commit()
        database.refresh(row)
    return row


def settings_response(row: MonitoringSettings) -> dict[str, int | str | None]:
    return {
        "server_check_interval_minutes": row.server_check_interval_minutes,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


@router.get("/monitoring")
def read_monitoring_settings(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, int | str | None]:
    return settings_response(get_or_create_monitoring_settings(database))


@router.put("/monitoring")
def update_monitoring_settings(
    payload: MonitoringSettingsUpdate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, int | str | None]:
    row = get_or_create_monitoring_settings(database)
    row.server_check_interval_minutes = payload.server_check_interval_minutes
    row.last_server_check_at = None
    database.execute(
        update(MonitoredServer).values(ssh_check_interval_minutes=payload.server_check_interval_minutes)
    )
    database.commit()
    database.refresh(row)
    return settings_response(row)


@router.get("/worker-jobs")
def read_worker_jobs(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, list[dict[str, str | int | None]]]:
    states = {
        row.job_id: row
        for row in database.scalars(select(WorkerJobStatus)).all()
    }
    jobs = []
    for definition in worker_job_catalog():
        state = states.get(definition["job_id"])
        jobs.append({
            **definition,
            "last_started_at": state.last_started_at.isoformat() if state and state.last_started_at else None,
            "last_finished_at": state.last_finished_at.isoformat() if state and state.last_finished_at else None,
            "last_status": state.last_status if state else "never",
            "last_result_count": state.last_result_count if state else None,
        })
    return {"jobs": jobs}
