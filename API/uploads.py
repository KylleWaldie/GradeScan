"""Reading photos uploaded to the API."""
from typing import Optional

from fastapi import HTTPException, UploadFile

MAX_UPLOAD_BYTES = 15 * 1024 * 1024   # 15 MB per photo


def read_image(file: Optional[UploadFile]) -> Optional[bytes]:
    """The uploaded image's bytes, None if no file was sent, or a 400/413 error."""
    if file is None or not file.filename and not file.size:
        return None
    if file.content_type and not file.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Files must be images")
    data = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Image is too large (15 MB max)")
    return data or None
