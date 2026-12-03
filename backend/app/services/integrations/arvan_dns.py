"""ArvanCloud CDN/DNS API client."""

from typing import Any
from urllib.parse import quote

import httpx
from fastapi import HTTPException

ARVAN_API_BASE = "https://napi.arvancloud.ir/cdn/4.0"


def _authorization_value(api_key: str) -> str:
    key = api_key.strip()
    return key if key.lower().startswith("apikey ") else f"Apikey {key}"


def request_arvan(
    api_key: str,
    method: str,
    path: str,
    *,
    params: dict[str, Any] | None = None,
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    try:
        response = httpx.request(
            method,
            f"{ARVAN_API_BASE}{path}",
            headers={"Authorization": _authorization_value(api_key), "Accept": "application/json"},
            params=params,
            json=payload,
            timeout=httpx.Timeout(15.0, connect=5.0),
        )
    except httpx.TimeoutException:
        raise HTTPException(status_code=502, detail="ArvanCloud did not respond in time. Try again.") from None
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="Could not reach the ArvanCloud API.") from None

    if not response.is_success:
        if response.status_code in {401, 403}:
            message = "ArvanCloud rejected this API key. Check the key and its resource permissions."
        elif response.status_code == 404:
            message = "ArvanCloud could not find this domain or DNS record. Refresh the page and try again."
        elif response.status_code == 429:
            message = "ArvanCloud rate-limited the request. Wait a moment and try again."
        else:
            message = f"The ArvanCloud API returned an error (HTTP {response.status_code})."
        raise HTTPException(status_code=502, detail=message)

    if response.status_code == 204 or not response.content:
        return {}
    try:
        result = response.json()
    except ValueError:
        raise HTTPException(status_code=502, detail="ArvanCloud returned an invalid response.") from None
    if not isinstance(result, dict):
        raise HTTPException(status_code=502, detail="ArvanCloud returned an unexpected response.")
    return result


def data_list(response: dict[str, Any]) -> list[Any]:
    data = response.get("data", [])
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        items = data.get("data")
        if isinstance(items, list):
            return items
    raise HTTPException(status_code=502, detail="ArvanCloud returned an unexpected list response.")


def list_resource_items(api_key: str, path: str) -> list[Any]:
    items: list[Any] = []
    previous_page_signature = ""
    last_page: int | None = None

    for page in range(1, 101):
        response = request_arvan(api_key, "GET", path, params={"page": page})
        batch = data_list(response)
        data = response.get("data")
        meta = response.get("meta") or response.get("pagination") or (data.get("meta") if isinstance(data, dict) else {}) or {}
        if isinstance(meta, dict):
            last = meta.get("last_page") or meta.get("lastPage") or meta.get("total_pages")
            if isinstance(last, int):
                last_page = last

        if not batch:
            break
        signature_parts = [
            str(item.get("id") or item.get("domain") or item.get("name") or item)
            if isinstance(item, dict) else str(item)
            for item in batch
        ]
        signature = "|".join(sorted(signature_parts))
        if page > 1 and signature and signature == previous_page_signature:
            break
        items.extend(batch)
        previous_page_signature = signature
        if last_page is not None and page >= last_page:
            break

    return items


def list_arvan_domains(api_key: str) -> list[dict[str, Any]]:
    return [item for item in list_resource_items(api_key, "/domains") if isinstance(item, dict)]


def domain_path(domain: str) -> str:
    normalized = domain.strip().rstrip(".")
    if not normalized or len(normalized) > 253 or "/" in normalized or "\\" in normalized:
        raise HTTPException(status_code=422, detail="Enter a valid domain name.")
    return quote(normalized, safe=".")
