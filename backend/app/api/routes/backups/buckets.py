"""Storage buckets: listing, creation, connection tests and project assignment."""

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db, require_admin
from app.db.models.backups import BackupObject, BackupSyncRun, Project, S3Account, StorageBucket
from app.db.models.users import User
from app.schemas.buckets import (
    BucketConnectionTestResponse,
    BucketConnectionUpdate,
    BucketCreate,
    BucketProjectUpdate,
    BucketResponse,
)
from app.services.backups.s3 import s3_client

router = APIRouter(prefix="/api/v1/buckets", tags=["buckets"])


def serialize_bucket(
    bucket: StorageBucket,
    account_name: str,
    project: Project | None,
    latest_run: BackupSyncRun | None = None,
) -> BucketResponse:
    return BucketResponse(
        id=bucket.id,
        s3_account_id=bucket.s3_account_id,
        s3_account_name=account_name,
        project_id=project.id if project else None,
        project_title=project.title if project else "Unassigned",
        name=bucket.name,
        endpoint_url=bucket.endpoint_url,
        region=bucket.region,
        use_path_style=bucket.use_path_style,
        prefix=bucket.prefix,
        last_sync_at=latest_run.finished_at if latest_run else None,
        last_sync_status=latest_run.status if latest_run else None,
        created_at=bucket.created_at,
    )


@router.get("", response_model=list[BucketResponse])
def list_buckets(
    _: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> list[BucketResponse]:
    rows = database.execute(
        select(StorageBucket, S3Account.name, Project)
        .join(S3Account, StorageBucket.s3_account_id == S3Account.id)
        .outerjoin(Project, Project.storage_bucket_id == StorageBucket.id)
        .order_by(StorageBucket.created_at.desc())
    ).all()
    bucket_ids = [bucket.id for bucket, _, _ in rows]
    runs = database.scalars(
        select(BackupSyncRun)
        .where(BackupSyncRun.bucket_id.in_(bucket_ids))
        .order_by(BackupSyncRun.bucket_id, BackupSyncRun.started_at.desc())
    ).all() if bucket_ids else []
    latest_runs: dict[int, BackupSyncRun] = {}
    for run in runs:
        latest_runs.setdefault(run.bucket_id, run)
    return [serialize_bucket(bucket, account_name, project, latest_runs.get(bucket.id)) for bucket, account_name, project in rows]


@router.post("", response_model=BucketResponse, status_code=status.HTTP_201_CREATED)
def create_bucket(
    payload: BucketCreate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> BucketResponse:
    account = database.get(S3Account, payload.s3_account_id)
    if not account:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="S3 account not found")
    if not account.is_active:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Activate this S3 account before adding buckets")
    project = database.get(Project, payload.project_id) if payload.project_id is not None else None
    if payload.project_id is not None and not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    if project and project.storage_bucket_id:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This project already has a bucket")
    bucket = StorageBucket(
        s3_account_id=account.id,
        name=payload.name.strip(),
        endpoint_url=payload.endpoint_url.strip().rstrip("/"),
        region=payload.region.strip(),
        use_path_style=payload.use_path_style,
        prefix=payload.prefix.strip().strip("/"),
    )
    database.add(bucket)
    try:
        database.flush()
        if project:
            project.storage_bucket_id = bucket.id
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This bucket is already defined for the selected S3 account") from None
    database.refresh(bucket)
    return serialize_bucket(bucket, account.name, project)


@router.post("/{bucket_id}/test-connection", response_model=BucketConnectionTestResponse)
def test_bucket_connection(
    bucket_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> BucketConnectionTestResponse:
    bucket = database.get(StorageBucket, bucket_id)
    if not bucket:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bucket not found")
    account = database.get(S3Account, bucket.s3_account_id)
    if not account or not account.is_active:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Activate the S3 account before testing this bucket")
    try:
        s3_client(account, bucket).list_objects_v2(Bucket=bucket.name, MaxKeys=1)
    except ClientError as error:
        code = error.response.get("Error", {}).get("Code", "")
        detail = "The bucket request was rejected. Check its name, endpoint, region, and S3 permissions."
        if code in {"InvalidAccessKeyId", "SignatureDoesNotMatch", "AccessDenied", "403"}:
            detail = "The S3 request was denied. Check the keys and whether they can list this bucket's objects."
        elif code in {"NoSuchBucket", "404", "NotFound"}:
            detail = "The bucket was not found at this endpoint. Check its name and region."
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=detail) from None
    except BotoCoreError:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Could not reach the S3 endpoint. Check endpoint, region, and network access.") from None
    except RuntimeError as error:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)) from None
    return BucketConnectionTestResponse(reachable=True, bucket_name=bucket.name, can_list_objects=True)


@router.patch("/{bucket_id}/connection", response_model=BucketResponse)
def update_bucket_connection(
    bucket_id: int,
    payload: BucketConnectionUpdate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> BucketResponse:
    bucket = database.get(StorageBucket, bucket_id)
    if not bucket:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bucket not found")
    project = database.scalar(select(Project).where(Project.storage_bucket_id == bucket.id))
    account = database.get(S3Account, bucket.s3_account_id)
    bucket.name = payload.name.strip()
    bucket.endpoint_url = payload.endpoint_url.strip().rstrip("/")
    bucket.region = payload.region.strip()
    bucket.use_path_style = payload.use_path_style
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This bucket name already exists for the selected S3 account") from None
    database.refresh(bucket)
    return serialize_bucket(bucket, account.name, project)


@router.patch("/{bucket_id}/project", response_model=BucketResponse)
def assign_bucket_to_project(
    bucket_id: int,
    payload: BucketProjectUpdate,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> BucketResponse:
    bucket = database.get(StorageBucket, bucket_id)
    if not bucket:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bucket not found")
    project = database.get(Project, payload.project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    if project.storage_bucket_id and project.storage_bucket_id != bucket.id:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This project already has a bucket")
    previous_project = database.scalar(select(Project).where(Project.storage_bucket_id == bucket.id))
    if previous_project and previous_project.id != project.id:
        previous_project.storage_bucket_id = None
    project.storage_bucket_id = bucket.id
    # Backups already found in the bucket now belong to the project that owns it.
    database.execute(update(BackupObject).where(BackupObject.bucket_id == bucket.id).values(project_id=project.id))
    account = database.get(S3Account, bucket.s3_account_id)
    database.commit()
    database.refresh(bucket)
    return serialize_bucket(bucket, account.name, project)
