import uuid
from pathlib import Path

from fastapi import APIRouter, File, Header, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from app.audit import record_audit
from app.config import get_settings
from app.dependencies import CurrentUser, DbSession
from app.models import InspectionAttachment, InspectionStatus, User
from app.routers.inspections import get_accessible_inspection, has_role

router = APIRouter(prefix="/api/inspections", tags=["attachments"])
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
ALLOWED_TYPES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "application/pdf": ".pdf",
}
SIGNATURES = {
    "image/jpeg": lambda data: data.startswith(b"\xff\xd8\xff"),
    "image/png": lambda data: data.startswith(b"\x89PNG\r\n\x1a\n"),
    "image/webp": lambda data: len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP",
    "application/pdf": lambda data: data.startswith(b"%PDF-"),
}


def _can_attach(user: User, inspection, db: DbSession) -> None:
    if inspection.assignee_id != user.id and not has_role(user, "supervisor", db):
        raise HTTPException(status_code=403, detail="Only the assigned inspector or a supervisor may attach files")
    if inspection.status == InspectionStatus.APPROVED.value:
        raise HTTPException(status_code=409, detail="Approved inspections cannot be modified")


@router.post("/{inspection_id}/attachments", status_code=status.HTTP_201_CREATED)
async def upload_attachment(
    inspection_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    file: UploadFile = File(...),
    idempotency_key: uuid.UUID = Header(alias="Idempotency-Key"),
) -> dict:
    inspection = get_accessible_inspection(db, inspection_id, user, lock=True)
    prior = db.scalar(
        select(InspectionAttachment).where(InspectionAttachment.operation_id == idempotency_key)
    )
    if prior is not None:
        if prior.inspection_id != inspection.id or prior.uploaded_by_id != user.id:
            raise HTTPException(status_code=409, detail="Idempotency key belongs to another attachment")
        return {
            "id": str(prior.id),
            "file_name": prior.file_name,
            "content_type": prior.content_type,
            "created_at": prior.created_at,
        }
    _can_attach(user, inspection, db)
    content_type = (file.content_type or "").lower()
    extension = ALLOWED_TYPES.get(content_type)
    if extension is None:
        raise HTTPException(status_code=415, detail="Only JPEG, PNG, WebP images and PDF documents are accepted")
    content = await file.read(MAX_UPLOAD_BYTES + 1)
    if not content or len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Attachment must be between 1 byte and 10 MB")
    if not SIGNATURES[content_type](content):
        raise HTTPException(status_code=415, detail="File content does not match the declared media type")

    original_name = (file.filename or "attachment").replace("\\", "/").rsplit("/", 1)[-1]
    original_name = "".join(char for char in original_name if char.isprintable())[:255] or "attachment"
    storage_name = f"{uuid.uuid4()}{extension}"
    storage_path = Path(get_settings().upload_dir) / storage_name
    storage_path.parent.mkdir(parents=True, exist_ok=True)
    storage_path.write_bytes(content)
    attachment = InspectionAttachment(
        inspection_id=inspection.id,
        uploaded_by_id=user.id,
        operation_id=idempotency_key,
        file_name=original_name,
        content_type=content_type,
        storage_key=storage_name,
    )
    db.add(attachment)
    record_audit(db, user.id, "attachment_uploaded", "inspection", str(inspection.id), {"file_name": original_name})
    try:
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        storage_path.unlink(missing_ok=True)
        raise
    db.refresh(attachment)
    return {
        "id": str(attachment.id),
        "file_name": attachment.file_name,
        "content_type": attachment.content_type,
        "created_at": attachment.created_at,
    }


@router.get("/{inspection_id}/attachments")
def list_attachments(inspection_id: uuid.UUID, user: CurrentUser, db: DbSession) -> list[dict]:
    inspection = get_accessible_inspection(db, inspection_id, user)
    attachments = db.scalars(
        select(InspectionAttachment)
        .where(InspectionAttachment.inspection_id == inspection.id)
        .order_by(InspectionAttachment.created_at)
    ).all()
    return [
        {
            "id": str(attachment.id),
            "file_name": attachment.file_name,
            "content_type": attachment.content_type,
            "created_at": attachment.created_at,
        }
        for attachment in attachments
    ]


@router.get("/{inspection_id}/attachments/{attachment_id}")
def download_attachment(
    inspection_id: uuid.UUID,
    attachment_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
) -> FileResponse:
    inspection = get_accessible_inspection(db, inspection_id, user)
    attachment = db.scalar(
        select(InspectionAttachment).where(
            InspectionAttachment.id == attachment_id,
            InspectionAttachment.inspection_id == inspection.id,
        )
    )
    if attachment is None:
        raise HTTPException(status_code=404, detail="Attachment not found")
    path = Path(get_settings().upload_dir) / attachment.storage_key
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Attachment file is unavailable")
    return FileResponse(path, filename=attachment.file_name, media_type=attachment.content_type)
