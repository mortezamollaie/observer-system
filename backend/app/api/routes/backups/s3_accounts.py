"""S3 accounts: listing, creation, status and bucket discovery."""

from urllib.parse import urlsplit

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db, require_admin
from app.core.crypto import decrypt_credential, encrypt_credential
from app.core.security import hash_password
from app.db.models.backups import S3Account, StorageBucket
from app.db.models.users import User
from app.schemas.s3_accounts import (
    BucketDiscoveryRequest,
    DiscoveredBucketResponse,
    S3AccountCreate,
    S3AccountResponse,
    S3AccountUpdate,
)

router = APIRouter(prefix="/api/v1/s3-accounts", tags=["s3 accounts"])


def serialize_account(account: S3Account) -> S3AccountResponse:
    return S3AccountResponse(
        id=account.id,
        name=account.name,
        provider=account.provider,
        is_active=account.is_active,
        has_access_key=bool(account.access_key_id_hash),
        has_secret_key=bool(account.secret_access_key_hash),
        credentials_ready=bool(account.access_key_id_encrypted and account.secret_access_key_encrypted),
        created_at=account.created_at,
    )


@router.get("", response_model=list[S3AccountResponse])
def list_accounts(
    _: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> list[S3AccountResponse]:
    accounts = database.scalars(select(S3Account).order_by(S3Account.created_at.desc())).all()
    return [serialize_account(account) for account in accounts]


@router.post("", response_model=S3AccountResponse, status_code=status.HTTP_201_CREATED)
def create_account(
    payload: S3AccountCreate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> S3AccountResponse:
    account = S3Account(
        name=payload.name.strip(),
        provider=payload.provider.strip(),
        endpoint_url="",
        region="",
        bucket_name="",
        access_key_id_hash=hash_password(payload.access_key_id),
        secret_access_key_hash=hash_password(payload.secret_access_key),
        access_key_id_encrypted=encrypt_credential(payload.access_key_id),
        secret_access_key_encrypted=encrypt_credential(payload.secret_access_key),
        use_path_style=False,
        is_active=payload.is_active,
    )
    database.add(account)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An S3 account with this name already exists") from None
    database.refresh(account)
    return serialize_account(account)


@router.patch("/{account_id}", response_model=S3AccountResponse)
def update_account_status(
    account_id: int,
    payload: S3AccountUpdate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> S3AccountResponse:
    account = database.get(S3Account, account_id)
    if not account:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="S3 account not found")
    account.is_active = payload.is_active
    database.commit()
    database.refresh(account)
    return serialize_account(account)


@router.post("/{account_id}/discover-buckets", response_model=list[DiscoveredBucketResponse])
def discover_buckets(
    account_id: int,
    payload: BucketDiscoveryRequest,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> list[DiscoveredBucketResponse]:
    account = database.get(S3Account, account_id)
    if not account:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="S3 account not found")
    if not account.is_active:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Activate this S3 account before using it")
    if not account.access_key_id_encrypted or not account.secret_access_key_encrypted:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Credentials must be re-entered before this S3 account can be used")

    endpoint = payload.endpoint_url.strip().rstrip("/")
    parsed = urlsplit(endpoint)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Endpoint must be an HTTPS URL without credentials, query, or fragment")

    try:
        client = boto3.client(
            "s3",
            endpoint_url=endpoint,
            region_name=payload.region.strip() or None,
            aws_access_key_id=decrypt_credential(account.access_key_id_encrypted),
            aws_secret_access_key=decrypt_credential(account.secret_access_key_encrypted),
            config=Config(
                signature_version="s3v4",
                s3={"addressing_style": "path" if payload.use_path_style else "virtual"},
                connect_timeout=5,
                read_timeout=10,
                retries={"max_attempts": 1},
            ),
        )
        remote_buckets = client.list_buckets().get("Buckets", [])
    except ClientError as error:
        code = error.response.get("Error", {}).get("Code", "")
        message = "The provider rejected the request. Check the endpoint, region, credentials, and bucket-list permission."
        if code in {"InvalidAccessKeyId", "SignatureDoesNotMatch", "AccessDenied", "403"}:
            message = "The provider rejected the request. Check the S3 keys and bucket-list permission."
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=message) from None
    except BotoCoreError:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Could not reach the S3 endpoint. Check the endpoint, region, and network access.") from None
    except RuntimeError as error:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from None

    configured_names = set(database.scalars(
        select(StorageBucket.name).where(StorageBucket.s3_account_id == account.id)
    ).all())
    return [
        DiscoveredBucketResponse(
            name=bucket["Name"],
            created_at=bucket.get("CreationDate"),
            configured=bucket["Name"] in configured_names,
        )
        for bucket in remote_buckets
        if bucket.get("Name")
    ]
