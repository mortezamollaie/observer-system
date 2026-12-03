"""ArvanCloud cloud servers listing and details."""

from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.core.crypto import decrypt_credential
from app.db.models.dns import ArvanDnsAccount
from app.db.models.users import User
from app.services.integrations.arvan_cloud import (
    list_ecc_items,
    normalize_region_code,
    request_arvan_ecc,
    without_sensitive_values,
)

router = APIRouter(prefix="/api/v1/arvan-cloud", tags=["ArvanCloud Cloud Server"])


def _account_api_key(account: ArvanDnsAccount) -> str:
    try:
        return decrypt_credential(account.api_key_encrypted)
    except RuntimeError:
        raise HTTPException(status_code=409, detail="Stored API key cannot be decrypted. Remove and reconnect this account.") from None


def _account_or_error(account_id: int, database: Session) -> ArvanDnsAccount:
    account = database.get(ArvanDnsAccount, account_id)
    if not account:
        raise HTTPException(status_code=404, detail="ArvanCloud connection not found")
    if not account.is_active:
        raise HTTPException(status_code=409, detail="Activate this ArvanCloud connection before using it")
    if not account.api_key_encrypted:
        raise HTTPException(status_code=409, detail="Re-enter the API key before using this connection")
    return account


@router.get("/servers")
def list_cloud_servers(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, Any]:
    accounts = database.scalars(select(ArvanDnsAccount).order_by(ArvanDnsAccount.name.asc())).all()
    servers: list[dict[str, Any]] = []
    account_statuses: list[dict[str, Any]] = []

    for account in accounts:
        status: dict[str, Any] = {
            "id": account.id,
            "name": account.name,
            "is_active": account.is_active,
            "region_count": 0,
            "server_count": 0,
            "error": None,
            "region_errors": [],
        }
        if not account.is_active:
            account_statuses.append(status)
            continue
        if not account.api_key_encrypted:
            status["error"] = "Re-enter the API key before using this connection."
            account_statuses.append(status)
            continue

        try:
            api_key = _account_api_key(account)
            regions = list_ecc_items(api_key, "/regions", paginate=False)
        except HTTPException as error:
            status["error"] = error.detail
            account_statuses.append(status)
            continue

        status["region_count"] = len(regions)
        account_servers: list[dict[str, Any]] = []
        for region_item in regions:
            region_code = normalize_region_code(region_item)
            if not region_code:
                continue
            region_name = region_item.get("title") or region_item.get("display_name") or region_item.get("name") or region_code
            try:
                region_servers = list_ecc_items(api_key, f"/regions/{quote(region_code, safe='-_')}/servers")
            except HTTPException as error:
                status["region_errors"].append({"region": region_code, "error": error.detail})
                continue
            for remote_server in region_servers:
                server = without_sensitive_values(remote_server)
                server.update({
                    "account_id": account.id,
                    "account_name": account.name,
                    "region": region_code,
                    "region_name": region_name,
                })
                account_servers.append(server)

        status["server_count"] = len(account_servers)
        servers.extend(account_servers)
        account_statuses.append(status)

    servers.sort(key=lambda item: (
        str(item.get("region", "")).casefold(),
        str(item.get("name", "")).casefold(),
        str(item.get("account_name", "")).casefold(),
    ))
    return {"servers": servers, "accounts": account_statuses}


@router.get("/servers/{account_id}/{region}/{server_id}")
def get_cloud_server(
    account_id: int,
    region: str,
    server_id: str,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, Any]:
    account = _account_or_error(account_id, database)
    region_code = quote(region.strip(), safe="-_")
    encoded_server_id = quote(server_id.strip(), safe="-_")
    if not region_code or not encoded_server_id or "/" in region or "/" in server_id:
        raise HTTPException(status_code=422, detail="Invalid region or server ID")
    response = request_arvan_ecc(_account_api_key(account), f"/regions/{region_code}/servers/{encoded_server_id}")
    data = response.get("data", response)
    if not isinstance(data, dict):
        raise HTTPException(status_code=502, detail="ArvanCloud returned unexpected server details.")
    return without_sensitive_values(data)
