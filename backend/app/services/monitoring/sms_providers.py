"""SMS gateway adapters, registered by provider name for future integrations."""

import json
import logging
import re
from dataclasses import dataclass
from typing import Protocol
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

logger = logging.getLogger(__name__)


_MAX_PROVIDER_RESPONSE_BYTES = 16384


@dataclass(frozen=True)
class SmsProviderResult:
    accepted: bool
    response: str


def _response_text(status_code: int, body: bytes) -> str:
    truncated = len(body) > _MAX_PROVIDER_RESPONSE_BYTES
    text = body[:_MAX_PROVIDER_RESPONSE_BYTES].decode("utf-8", errors="replace")
    response = f"HTTP {status_code}\n{text}" if text else f"HTTP {status_code} (empty response body)"
    return f"{response}\n[Response truncated]" if truncated else response


def build_pattern_parameters(
    server_parameter_name: str,
    item_parameter_name: str,
    value_parameter_name: str,
    server_name: str,
    item_name: str,
    value_text: str,
) -> list[dict[str, str]]:
    """Build the three SMS.ir pattern fields identically for tests and alerts."""
    return [
        {"name": server_parameter_name, "value": server_name},
        {"name": item_parameter_name, "value": item_name},
        {"name": value_parameter_name, "value": value_text},
    ]


def normalize_iranian_mobile(value: str) -> str:
    digits = value.translate(str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789"))
    digits = re.sub(r"[\s()\-]", "", digits)
    if digits.startswith("+98"):
        digits = "0" + digits[3:]
    elif digits.startswith("0098"):
        digits = "0" + digits[4:]
    elif digits.startswith("98"):
        digits = "0" + digits[2:]
    elif re.fullmatch(r"9\d{9}", digits):
        digits = "0" + digits
    if not re.fullmatch(r"09\d{9}", digits):
        raise ValueError("Enter an Iranian mobile number, such as 09123456789")
    return digits


class SmsProvider(Protocol):
    def send_pattern(
        self,
        api_key: str,
        mobile: str,
        template_id: int,
        parameters: list[dict[str, str]],
    ) -> SmsProviderResult: ...


class _NoRedirectHandler(HTTPRedirectHandler):
    """Keep the API key on the fixed SMS.ir origin if that endpoint redirects."""

    def redirect_request(self, request, file_pointer, code, message, headers, new_url):
        return None


class SmsIrProvider:
    endpoint = "https://api.sms.ir/v1/send/verify"

    def send_pattern(
        self,
        api_key: str,
        mobile: str,
        template_id: int,
        parameters: list[dict[str, str]],
    ) -> SmsProviderResult:
        body = json.dumps({
            "mobile": mobile,
            "templateId": template_id,
            "parameters": [
                {"name": item["name"], "value": item["value"]}
                for item in parameters
            ],
        }).encode("utf-8")
        request = Request(
            self.endpoint,
            data=body,
            headers={
                "X-API-KEY": api_key,
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
            method="POST",
        )
        opener = build_opener(_NoRedirectHandler)
        try:
            with opener.open(request, timeout=8) as response:
                response_status = response.status
                response_body = response.read(_MAX_PROVIDER_RESPONSE_BYTES + 1)
        except HTTPError as error:
            response_text = _response_text(error.code, error.read(_MAX_PROVIDER_RESPONSE_BYTES + 1))
            logger.warning("SMS.ir returned HTTP status %s", error.code)
            return SmsProviderResult(False, response_text)
        except (URLError, TimeoutError, OSError) as error:
            logger.warning("SMS.ir request failed (%s)", type(error).__name__)
            return SmsProviderResult(False, f"No HTTP response received ({type(error).__name__}).")

        response_text = _response_text(response_status, response_body)
        if not 200 <= response_status < 300:
            logger.warning("SMS.ir returned HTTP status %s", response_status)
            return SmsProviderResult(False, response_text)
        try:
            payload = json.loads(response_body[:_MAX_PROVIDER_RESPONSE_BYTES].decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            logger.warning("SMS.ir returned an unreadable response body")
            return SmsProviderResult(False, response_text)

        status = payload.get("status", payload.get("Status")) if isinstance(payload, dict) else None
        if status not in (1, "1"):
            logger.warning("SMS.ir rejected a pattern send (provider status=%s)", status)
            return SmsProviderResult(False, response_text)
        return SmsProviderResult(True, response_text)


SMS_PROVIDERS: dict[str, SmsProvider] = {
    "smsir": SmsIrProvider(),
}


def send_pattern(
    provider_name: str,
    api_key: str,
    mobile: str,
    template_id: int,
    parameters: list[dict[str, str]],
) -> SmsProviderResult:
    provider = SMS_PROVIDERS.get(provider_name)
    if provider is None:
        logger.error("SMS provider is not registered: %s", provider_name)
        return SmsProviderResult(False, f"SMS provider is not registered: {provider_name}.")
    return provider.send_pattern(api_key, mobile, template_id, parameters)
