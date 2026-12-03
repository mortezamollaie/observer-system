"""S3 client construction and endpoint validation and normalization for storage accounts."""

from urllib.parse import urlsplit, urlunsplit

import boto3
from botocore.config import Config

from app.core.crypto import decrypt_credential
from app.db.models.backups import S3Account, StorageBucket


def normalize_endpoint_url(endpoint_url: str, bucket_name: str) -> str:
    """Accept either a provider endpoint or a bucket-specific virtual-host URL.

    boto3 receives the bucket separately, so passing a URL such as
    ``https://my-bucket.s3.provider.example`` directly would make it add the
    bucket a second time. Stripping that one matching prefix keeps existing
    bucket-specific configurations working while retaining normal endpoints.
    """
    parsed = urlsplit(endpoint_url)
    hostname = parsed.hostname or ""
    prefix = f"{bucket_name.lower()}."
    if not hostname.lower().startswith(prefix):
        return endpoint_url
    provider_host = hostname[len(prefix):]
    port = f":{parsed.port}" if parsed.port else ""
    return urlunsplit((parsed.scheme, f"{provider_host}{port}", parsed.path, parsed.query, parsed.fragment))


def s3_client(account: S3Account, bucket: StorageBucket):
    if not account.access_key_id_encrypted or not account.secret_access_key_encrypted:
        raise RuntimeError("Credentials must be re-entered before this S3 account can be used")
    return boto3.client(
        "s3",
        endpoint_url=normalize_endpoint_url(bucket.endpoint_url, bucket.name),
        region_name=bucket.region or None,
        aws_access_key_id=decrypt_credential(account.access_key_id_encrypted),
        aws_secret_access_key=decrypt_credential(account.secret_access_key_encrypted),
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "path" if bucket.use_path_style else "virtual"},
            connect_timeout=5,
            read_timeout=15,
            retries={"max_attempts": 1},
        ),
    )


def validate_s3_endpoint(value: str) -> str:
    endpoint = value.strip().rstrip("/")
    try:
        parsed = urlsplit(endpoint)
        valid = parsed.scheme == "https" and parsed.hostname and not parsed.username and not parsed.password and not parsed.query and not parsed.fragment
        parsed.port  # Force invalid port syntax to fail validation too.
    except ValueError:
        valid = False
    if not valid:
        raise ValueError("Endpoint must be an HTTPS URL without credentials, query, or fragment")
    return endpoint
