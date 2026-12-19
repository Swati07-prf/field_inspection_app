from fastapi import APIRouter
from sqlalchemy import func, select

from app.dependencies import CurrentUser, DbSession
from app.models import Inspection, Role, user_roles
from app.schemas import DashboardRead

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


@router.get("", response_model=DashboardRead)
def get_dashboard(user: CurrentUser, db: DbSession) -> DashboardRead:
    is_supervisor = db.scalar(
        select(Role.id)
        .join(user_roles, user_roles.c.role_id == Role.id)
        .where(user_roles.c.user_id == user.id, Role.role_name == "supervisor")
    ) is not None
    query = select(Inspection.status, func.count(Inspection.id)).where(Inspection.archived_at.is_(None))
    if not is_supervisor:
        query = query.where(Inspection.assignee_id == user.id)
    counts = dict(db.execute(query.group_by(Inspection.status)).all())
    return DashboardRead(
        total_inspections=sum(counts.values()),
        assigned=counts.get("assigned", 0),
        in_progress=counts.get("in_progress", 0),
        submitted=counts.get("submitted", 0),
        approved=counts.get("approved", 0),
        rejected=counts.get("rejected", 0),
    )
