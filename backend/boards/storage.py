import logging
import uuid

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from django.conf import settings

logger = logging.getLogger(__name__)

# Shared by every request: boto3 clients are safe to use from several threads.
client = boto3.client(
    "s3",
    endpoint_url=settings.AWS_ENDPOINT_URL_S3,
    aws_access_key_id=settings.AWS_ACCESS_KEY_ID,
    aws_secret_access_key=settings.AWS_SECRET_ACCESS_KEY,
    region_name=settings.AWS_REGION,
    config=Config(
        connect_timeout=5,
        read_timeout=30,
        signature_version="s3v4",  # The only one Neon accepts, also for links.
        s3={"addressing_style": "path"},  # The only style Neon supports.
    ),
)


# The browser downloads the PDF straight away. The rest is for clocks that disagree.
LINK_SECONDS = 5 * 60


class StorageError(Exception):
    pass


def save_pdf(file):
    """Stores the file and returns its key."""
    # Random, so that names chosen by users never become paths or overwrite a file.
    key = f"pdfs/{uuid.uuid4()}.pdf"
    file.seek(0)
    try:
        client.put_object(
            Bucket=settings.STORAGE_BUCKET,
            Key=key,
            Body=file,
            ContentType="application/pdf",
        )
    except (BotoCoreError, ClientError) as error:
        raise StorageError from error
    return key


def load_pdf(key):
    """Returns the file's bytes."""
    try:
        return client.get_object(Bucket=settings.STORAGE_BUCKET, Key=key)["Body"].read()
    except (BotoCoreError, ClientError) as error:
        raise StorageError from error


def pdf_url(key):
    """A link that opens the file without signing in, until it expires. It is signed
    here, without asking Neon, so having one doesn't mean the file exists."""
    return client.generate_presigned_url(
        "get_object",
        Params={"Bucket": settings.STORAGE_BUCKET, "Key": key},
        ExpiresIn=LINK_SECONDS,
    )


def delete_pdf(key):
    """Never raises: a leftover file is harmless, and the rows are already gone."""
    try:
        client.delete_object(Bucket=settings.STORAGE_BUCKET, Key=key)
    except (BotoCoreError, ClientError):
        logger.exception("Couldn't delete %s from storage", key)
