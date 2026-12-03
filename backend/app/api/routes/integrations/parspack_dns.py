"""ParsPack DNS accounts, zones and records."""

from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.core.crypto import decrypt_credential, encrypt_credential
from app.db.models.dns import ParsPackDnsAccount
from app.db.models.users import User
from app.schemas.parspack_dns import AccountStatusUpdate, ParsPackDnsAccountCreate
from app.services.integrations.parspack_dns import data_list, list_parspack_zones, request_parspack

router = APIRouter(prefix="/api/v1/parspack-dns", tags=["ParsPack DNS"])


def serialize_account(account: ParsPackDnsAccount) -> dict[str, Any]:
    return {
        "id": account.id,
        "name": account.name,
        "is_active": account.is_active,
        "has_api_token": bool(account.api_token_encrypted),
        "created_at": account.created_at,
    }


def _account_or_error(account_id: int, database: Session, *, require_active: bool = True) -> ParsPackDnsAccount:
    account = database.get(ParsPackDnsAccount, account_id)
    if not account:
        raise HTTPException(status_code=404, detail="ParsPack connection not found")
    if require_active and not account.is_active:
        raise HTTPException(status_code=409, detail="Activate this ParsPack connection before using it")
    if not account.api_token_encrypted:
        raise HTTPException(status_code=409, detail="Re-enter the API token before using this connection")
    return account


def _account_api_token(account: ParsPackDnsAccount) -> str:
    try:
        return decrypt_credential(account.api_token_encrypted)
    except RuntimeError:
        raise HTTPException(
            status_code=409,
            detail="Stored API token cannot be decrypted. Remove and reconnect this account.",
        ) from None


@router.get("/accounts")
def list_accounts(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    accounts = database.scalars(select(ParsPackDnsAccount).order_by(ParsPackDnsAccount.created_at.desc())).all()
    return [serialize_account(account) for account in accounts]


@router.post("/accounts", status_code=status.HTTP_201_CREATED)
def create_account(
    payload: ParsPackDnsAccountCreate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, Any]:
    name = payload.name.strip()
    api_token = payload.api_token.strip()
    if not name or not api_token:
        raise HTTPException(status_code=422, detail="Connection name and API token are required")
    if database.scalar(select(ParsPackDnsAccount.id).where(ParsPackDnsAccount.name == name)):
        raise HTTPException(status_code=409, detail="A ParsPack connection with this name already exists")

    # Validate the bearer token against the documented zones endpoint before saving it.
    list_parspack_zones(api_token)
    account = ParsPackDnsAccount(
        name=name,
        api_token_encrypted=encrypt_credential(api_token),
        is_active=payload.is_active,
    )
    database.add(account)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=409, detail="A ParsPack connection with this name already exists") from None
    database.refresh(account)
    return serialize_account(account)


@router.patch("/accounts/{account_id}")
def update_account_status(
    account_id: int,
    payload: AccountStatusUpdate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, Any]:
    account = database.get(ParsPackDnsAccount, account_id)
    if not account:
        raise HTTPException(status_code=404, detail="ParsPack connection not found")
    account.is_active = payload.is_active
    database.commit()
    database.refresh(account)
    return serialize_account(account)


@router.delete("/accounts/{account_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(
    account_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> None:
    account = database.get(ParsPackDnsAccount, account_id)
    if not account:
        raise HTTPException(status_code=404, detail="ParsPack connection not found")
    database.delete(account)
    database.commit()


@router.post("/accounts/{account_id}/test")
def test_account(
    account_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, Any]:
    account = _account_or_error(account_id, database, require_active=False)
    zones = list_parspack_zones(_account_api_token(account))
    return {"account_id": account.id, "zone_count": len(zones)}


@router.get("/zones")
def list_zones(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, Any]:
    accounts = database.scalars(select(ParsPackDnsAccount).order_by(ParsPackDnsAccount.name.asc())).all()
    zones: list[dict[str, Any]] = []
    account_statuses: list[dict[str, Any]] = []

    for account in accounts:
        account_status: dict[str, Any] = {
            "id": account.id,
            "name": account.name,
            "is_active": account.is_active,
            "zone_count": 0,
            "error": None,
        }
        if account.is_active:
            try:
                remote_zones = list_parspack_zones(_account_api_token(account))
                account_status["zone_count"] = len(remote_zones)
                for remote_zone in remote_zones:
                    zone_uuid = remote_zone.get("uuid") or remote_zone.get("zone_uuid") or remote_zone.get("id")
                    if not isinstance(zone_uuid, (str, int)) or not str(zone_uuid):
                        continue
                    domain = (
                        remote_zone.get("domain")
                        or remote_zone.get("domain_name")
                        or remote_zone.get("name")
                        or remote_zone.get("host")
                    )
                    zones.append({
                        **remote_zone,
                        "zone_uuid": str(zone_uuid),
                        "domain": domain if isinstance(domain, str) and domain else str(zone_uuid),
                        "account_id": account.id,
                        "account_name": account.name,
                    })
            except HTTPException as error:
                account_status["error"] = error.detail
        account_statuses.append(account_status)

    zones.sort(key=lambda item: (str(item["domain"]).casefold(), item["account_name"].casefold()))
    return {"zones": zones, "accounts": account_statuses}


@router.get("/zones/{account_id}/{zone_uuid}/records")
def list_dns_records(
    account_id: int,
    zone_uuid: str,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> list[Any]:
    account = _account_or_error(account_id, database)
    encoded_zone_uuid = quote(zone_uuid.strip(), safe="-")
    path = f"/external/api/v2/zones/{encoded_zone_uuid}/dns-records"
    response = request_parspack(_account_api_token(account), path)
    return data_list(response, "DNS records")
