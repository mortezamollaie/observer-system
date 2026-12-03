"""ArvanCloud DNS accounts, domains and records."""

from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.core.crypto import decrypt_credential, encrypt_credential
from app.db.models.dns import ArvanDnsAccount
from app.db.models.users import User
from app.schemas.arvan_dns import AccountStatusUpdate, ArvanDnsAccountCreate, DnsRecordPayload
from app.services.integrations.arvan_dns import (
    domain_path,
    list_arvan_domains,
    list_resource_items,
    request_arvan,
)

router = APIRouter(prefix="/api/v1/arvan-dns", tags=["ArvanCloud DNS"])


def serialize_account(account: ArvanDnsAccount) -> dict[str, Any]:
    return {
        "id": account.id,
        "name": account.name,
        "is_active": account.is_active,
        "has_api_key": bool(account.api_key_encrypted),
        "created_at": account.created_at,
    }


def _account_or_error(account_id: int, database: Session, *, require_active: bool = True) -> ArvanDnsAccount:
    account = database.get(ArvanDnsAccount, account_id)
    if not account:
        raise HTTPException(status_code=404, detail="ArvanCloud connection not found")
    if require_active and not account.is_active:
        raise HTTPException(status_code=409, detail="Activate this ArvanCloud connection before using it")
    if not account.api_key_encrypted:
        raise HTTPException(status_code=409, detail="Re-enter the API key before using this connection")
    return account


def _account_api_key(account: ArvanDnsAccount) -> str:
    try:
        return decrypt_credential(account.api_key_encrypted)
    except RuntimeError:
        raise HTTPException(status_code=409, detail="Stored API key cannot be decrypted. Remove and reconnect this account.") from None


@router.get("/accounts")
def list_accounts(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    accounts = database.scalars(select(ArvanDnsAccount).order_by(ArvanDnsAccount.created_at.desc())).all()
    return [serialize_account(account) for account in accounts]


@router.post("/accounts", status_code=status.HTTP_201_CREATED)
def create_account(
    payload: ArvanDnsAccountCreate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, Any]:
    name = payload.name.strip()
    api_key = payload.api_key.strip()
    if not name or not api_key:
        raise HTTPException(status_code=422, detail="Connection name and API key are required")
    if database.scalar(select(ArvanDnsAccount.id).where(ArvanDnsAccount.name == name)):
        raise HTTPException(status_code=409, detail="An ArvanCloud connection with this name already exists")

    # Verify the machine-user key before persisting it.
    request_arvan(api_key, "GET", "/domains", params={"page": 1})
    account = ArvanDnsAccount(
        name=name,
        api_key_encrypted=encrypt_credential(api_key),
        is_active=payload.is_active,
    )
    database.add(account)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=409, detail="An ArvanCloud connection with this name already exists") from None
    database.refresh(account)
    return serialize_account(account)


@router.patch("/accounts/{account_id}")
def update_account_status(
    account_id: int,
    payload: AccountStatusUpdate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, Any]:
    account = database.get(ArvanDnsAccount, account_id)
    if not account:
        raise HTTPException(status_code=404, detail="ArvanCloud connection not found")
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
    account = database.get(ArvanDnsAccount, account_id)
    if not account:
        raise HTTPException(status_code=404, detail="ArvanCloud connection not found")
    database.delete(account)
    database.commit()


@router.post("/accounts/{account_id}/test")
def test_account(
    account_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, Any]:
    account = _account_or_error(account_id, database, require_active=False)
    domains = list_arvan_domains(_account_api_key(account))
    return {"account_id": account.id, "domain_count": len(domains)}


@router.get("/domains")
def list_domains(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, Any]:
    accounts = database.scalars(select(ArvanDnsAccount).order_by(ArvanDnsAccount.name.asc())).all()
    domains: list[dict[str, Any]] = []
    account_statuses: list[dict[str, Any]] = []

    for account in accounts:
        account_status: dict[str, Any] = {
            "id": account.id,
            "name": account.name,
            "is_active": account.is_active,
            "domain_count": 0,
            "error": None,
        }
        if account.is_active:
            try:
                remote_domains = list_arvan_domains(_account_api_key(account))
                account_status["domain_count"] = len(remote_domains)
                for remote_domain in remote_domains:
                    domain_name = remote_domain.get("domain") or remote_domain.get("name")
                    if not isinstance(domain_name, str) or not domain_name:
                        continue
                    domains.append({
                        **remote_domain,
                        "domain": domain_name,
                        "account_id": account.id,
                        "account_name": account.name,
                    })
            except HTTPException as error:
                account_status["error"] = error.detail
        account_statuses.append(account_status)

    domains.sort(key=lambda item: (item["domain"].casefold(), item["account_name"].casefold()))
    return {"domains": domains, "accounts": account_statuses}


@router.get("/domains/{account_id}/{domain}/records")
def list_dns_records(
    account_id: int,
    domain: str,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> list[Any]:
    account = _account_or_error(account_id, database)
    return list_resource_items(_account_api_key(account), f"/domains/{domain_path(domain)}/dns-records")


@router.post("/domains/{account_id}/{domain}/records")
def create_dns_record(
    account_id: int,
    domain: str,
    payload: DnsRecordPayload,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> Any:
    account = _account_or_error(account_id, database)
    response = request_arvan(
        _account_api_key(account),
        "POST",
        f"/domains/{domain_path(domain)}/dns-records",
        payload=payload.model_dump(exclude_none=True),
    )
    return response.get("data", response)


@router.put("/domains/{account_id}/{domain}/records/{record_id}")
def update_dns_record(
    account_id: int,
    domain: str,
    record_id: str,
    payload: DnsRecordPayload,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> Any:
    account = _account_or_error(account_id, database)
    response = request_arvan(
        _account_api_key(account),
        "PUT",
        f"/domains/{domain_path(domain)}/dns-records/{quote(record_id, safe='-')}",
        payload=payload.model_dump(exclude_none=True),
    )
    return response.get("data", response)


@router.delete("/domains/{account_id}/{domain}/records/{record_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_dns_record(
    account_id: int,
    domain: str,
    record_id: str,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> None:
    account = _account_or_error(account_id, database)
    request_arvan(
        _account_api_key(account),
        "DELETE",
        f"/domains/{domain_path(domain)}/dns-records/{quote(record_id, safe='-')}",
    )
