"""ArvanCloud cloud server (ECC) API client with secret redaction."""

from typing import Any

import httpx
from fastapi import HTTPException

ARVAN_ECC_API_BASE = "https://napi.arvancloud.ir/ecc/v1"


_SENSITIVE_KEY_PARTS = ("password", "adminpass", "private_key", "privatekey", "secret", "token", "authorization", "credential")


def _authorization_value(api_key: str) -> str:
    key = api_key.strip()
    return key if key.lower().startswith("apikey ") else f"Apikey {key}"


def request_arvan_ecc(api_key: str, path: str, *, page: int | None = None) -> dict[str, Any]:
    try:
        response = httpx.get(
            f"{ARVAN_ECC_API_BASE}{path}",
            headers={"Authorization": _authorization_value(api_key), "Accept": "application/json"},
            params={"page": page} if page is not None else None,
            timeout=httpx.Timeout(15.0, connect=5.0),
        )
    except httpx.TimeoutException:
        raise HTTPException(status_code=502, detail="ArvanCloud did not respond in time. Try again.") from None
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="Could not reach the ArvanCloud API.") from None

    if not response.is_success:
        if response.status_code in {401, 403}:
            message = "ArvanCloud rejected this API key or it does not have Cloud Server access."
        elif response.status_code == 404:
            message = "ArvanCloud could not find this region or server."
        elif response.status_code == 429:
            message = "ArvanCloud rate-limited the request. Wait a moment and try again."
        else:
            message = f"The ArvanCloud API returned an error (HTTP {response.status_code})."
        raise HTTPException(status_code=502, detail=message)

    if not response.content:
        return {}
    try:
        result = response.json()
    except ValueError:
        raise HTTPException(status_code=502, detail="ArvanCloud returned an invalid response.") from None
    if not isinstance(result, dict):
        raise HTTPException(status_code=502, detail="ArvanCloud returned an unexpected response.")
    return result


def _response_items(response: dict[str, Any]) -> list[Any]:
    data = response.get("data", [])
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        for key in ("data", "regions", "servers", "items", "results"):
            items = data.get(key)
            if isinstance(items, list):
                return items
        mapped_items = []
        for code, item in data.items():
            if isinstance(item, dict):
                mapped_items.append({"code": code, **item})
        if mapped_items:
            return mapped_items
    for key in ("regions", "servers", "items", "results"):
        items = response.get(key)
        if isinstance(items, list):
            return items
    raise HTTPException(status_code=502, detail="ArvanCloud returned an unexpected list response.")


def list_ecc_items(api_key: str, path: str, *, paginate: bool = True) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    previous_signature = ""
    last_page: int | None = None

    for page in (range(1, 101) if paginate else (None,)):
        response = request_arvan_ecc(api_key, path, page=page)
        batch = [item for item in _response_items(response) if isinstance(item, dict)]
        data = response.get("data")
        meta = response.get("meta") or response.get("pagination") or (data.get("meta") if isinstance(data, dict) else {}) or {}
        if isinstance(meta, dict):
            last = meta.get("last_page") or meta.get("lastPage") or meta.get("total_pages")
            if isinstance(last, int):
                last_page = last
        if not batch:
            break

        signature = "|".join(sorted(str(item.get("id") or item.get("code") or item.get("name") or item) for item in batch))
        if page is not None and page > 1 and signature and signature == previous_signature:
            break
        items.extend(batch)
        previous_signature = signature
        if last_page is not None and page is not None and page >= last_page:
            break

    return items


def normalize_region_code(region: dict[str, Any]) -> str | None:
    for key in ("code", "zone", "availability_zone", "region", "slug", "id", "name"):
        value = region.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
        if isinstance(value, dict):
            nested = first_region_value(value)
            if nested:
                return nested
    return None


def first_region_value(region: dict[str, Any]) -> str | None:
    for key in ("code", "zone", "availability_zone", "slug", "id", "name"):
        value = region.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def without_sensitive_values(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            key: without_sensitive_values(item)
            for key, item in value.items()
            if not any(part in str(key).replace("-", "_").lower() for part in _SENSITIVE_KEY_PARTS)
        }
    if isinstance(value, list):
        return [without_sensitive_values(item) for item in value]
    return value
