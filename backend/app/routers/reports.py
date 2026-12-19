import csv
import io

from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.dependencies import CurrentUser, DbSession, RequireSupervisor
from app.models import AuditLog, Inspection, Role, user_roles

router = APIRouter(prefix="/api", tags=["reports"])


@router.get("/reports/inspections.csv")
def export_inspections(user: CurrentUser, db: DbSession) -> StreamingResponse:
    is_supervisor = db.scalar(
        select(Role.id)
        .join(user_roles, user_roles.c.role_id == Role.id)
        .where(user_roles.c.user_id == user.id, Role.role_name == "supervisor")
    ) is not None
    query = (
        select(Inspection)
        .options(selectinload(Inspection.site), selectinload(Inspection.assignee))
        .where(Inspection.archived_at.is_(None))
        .order_by(Inspection.updated_at.desc())
    )
    if not is_supervisor:
        query = query.where(Inspection.assignee_id == user.id)
    rows = db.scalars(query).all()

    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerow(["Inspection ID", "Title", "Site", "Inspector", "Status", "Version", "Updated at"])
    for inspection in rows:
        writer.writerow(
            [
                inspection.id,
                inspection.title,
                inspection.site.name,
                inspection.assignee.full_name,
                inspection.status,
                inspection.version,
                inspection.updated_at.isoformat(),
            ]
        )
    return StreamingResponse(
        iter([buffer.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="inspections.csv"'},
    )


@router.get("/audit-logs")
def list_audit_logs(
    _supervisor: RequireSupervisor,
    db: DbSession,
    limit: int = 100,
) -> list[dict]:
    limit = min(max(limit, 1), 200)
    rows = db.scalars(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit)).all()
    return [
        {
            "id": row.id,
            "actor_id": str(row.actor_id) if row.actor_id else None,
            "action": row.action,
            "entity_type": row.entity_type,
            "entity_id": row.entity_id,
            "detail": row.detail,
            "created_at": row.created_at.isoformat(),
        }
        for row in rows
    ]
