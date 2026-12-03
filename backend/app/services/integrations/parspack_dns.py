"""ParsPack DNS API client."""

from typing import Any

import httpx
from fastapi import HTTPException

PARSPACK_API_BASE = "https://my.parspack.com"


def request_parspack(
    api_token: str,
    path: str,
    *,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    try:
        response = httpx.request(
            method,
            f"{PARSPACK_API_BASE}{path}",
            headers={
                "Authorization": f"Bearer {api_token.strip()}",
                "Accept": "application/json",
                "Accept-Language": "en",
            },
            json=payload,
            timeout=httpx.Timeout(15.0, connect=5.0),
        )
    except httpx.TimeoutException:
        raise HTTPException(status_code=502, detail="ParsPack did not respond in time. Try again.") from None
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="Could not reach the ParsPack API.") from None

    if not response.is_success:
        if response.status_code in {401, 403}:
            message = "ParsPack rejected this API token. Check the token and its access."
        elif response.status_code == 404:
            message = "ParsPack could not find this DNS zone. Refresh the page and try again."
        elif response.status_code == 429:
            message = "ParsPack rate-limited the request. Wait a moment and try again."
        else:
            message = f"The ParsPack API returned an error (HTTP {response.status_code})."
        raise HTTPException(status_code=502, detail=message)

    if response.status_code == 204 or not response.content:
        return {}
    try:
        result = response.json()
    except ValueError:
        raise HTTPException(status_code=502, detail="ParsPack returned an invalid response.") from None
    if not isinstance(result, dict):
        raise HTTPException(status_code=502, detail="ParsPack returned an unexpected response.")
    return result


def data_list(response: dict[str, Any], resource: str) -> list[Any]:
    data = response.get("data", [])
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        for key in ("data", resource):
            items = data.get(key)
            if isinstance(items, list):
                return items
        if data:
            return [data]
    raise HTTPException(status_code=502, detail=f"ParsPack returned an unexpected {resource} list.")


def list_parspack_zones(api_token: str) -> list[dict[str, Any]]:
    response = request_parspack(api_token, "/external/api/v1/zones")
    return [item for item in data_list(response, "zones") if isinstance(item, dict)]
