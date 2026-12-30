"""
Photo storage in S3.

Photos are private. The database stores each photo's "key" (its path in the bucket), and the
API hands the app a short-lived signed link when it needs to show one.

Key layout, so everything for one account can be found (and deleted) together:
    users/<user id>/cards/<card id>/front-<random>.jpg
    users/<user id>/cards/<card id>/scans/<scan id>/front.jpg
    users/<user id>/cards/<card id>/psa-label-<random>.jpg
"""
import uuid
from typing import Optional

import boto3
from botocore.config import Config

import settings

_s3 = None          # used by the API to read and write
_s3_public = None   # used only to sign links the phone/browser will open
if settings.STORAGE_ENABLED:
    _config = Config(signature_version="s3v4", s3={"addressing_style": "path"} if settings.S3_ENDPOINT_URL else {})
    _s3 = boto3.client("s3", region_name=settings.AWS_REGION, endpoint_url=settings.S3_ENDPOINT_URL, config=_config)
    _s3_public = boto3.client("s3", region_name=settings.AWS_REGION, config=_config,
                              endpoint_url=settings.S3_PUBLIC_ENDPOINT_URL or settings.S3_ENDPOINT_URL)


def ensure_bucket():
    """Local only: create the bucket in S3Mock. On AWS the bucket is created in the console."""
    if _s3 is not None and settings.S3_ENDPOINT_URL:
        try:
            _s3.head_bucket(Bucket=settings.S3_BUCKET)
        except Exception:
            try:
                _s3.create_bucket(Bucket=settings.S3_BUCKET)
            except Exception as e:   # never stop the server over this; uploads will log their own errors
                print(f"Could not create bucket {settings.S3_BUCKET}: {e}")


def card_prefix(user_id: str, card_id) -> str:
    return f"users/{user_id}/cards/{card_id}/"


def save_photo(key: str, data: bytes, content_type: str = "image/jpeg") -> Optional[str]:
    """Upload a photo. Returns its key, or None when storage isn't set up."""
    if _s3 is None or data is None:
        return None
    _s3.put_object(Bucket=settings.S3_BUCKET, Key=key, Body=data, ContentType=content_type)
    return key


def new_name(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:12]}.jpg"


def photo_url(key: Optional[str]) -> Optional[str]:
    """A link to a private photo that works for PHOTO_URL_SECONDS."""
    if _s3_public is None or not key:
        return None
    return _s3_public.generate_presigned_url("get_object", Params={"Bucket": settings.S3_BUCKET, "Key": key},
                                             ExpiresIn=settings.PHOTO_URL_SECONDS)


def delete_prefix(prefix: str) -> int:
    """Delete every photo whose key starts with prefix (a card, or a whole account)."""
    if _s3 is None:
        return 0
    deleted = 0
    for page in _s3.get_paginator("list_objects_v2").paginate(Bucket=settings.S3_BUCKET, Prefix=prefix):
        objects = [{"Key": o["Key"]} for o in page.get("Contents", [])]
        if objects:
            _s3.delete_objects(Bucket=settings.S3_BUCKET, Delete={"Objects": objects})
            deleted += len(objects)
    return deleted
