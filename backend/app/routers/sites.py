import uuid

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import select

from app.audit import record_audit
from app.dependencies import CurrentUser, DbSession, RequireSupervisor
from app.models import Inspection, Role, Site, user_roles
from app.schemas import SiteCreate, SiteRead, SiteUpdate

router = APIRouter(prefix="/api/sites", tags=["sites"])


@router.get("", response_model=list[SiteRead])
def list_sites(
    user: CurrentUser,
    db: DbSession,
    include_inactive: bool = Query(default=False),
) -> list[Site]:
    is_supervisor = db.scalar(
        select(Role.id)
        .join(user_roles, user_roles.c.role_id == Role.id)
        .where(user_roles.c.user_id == user.id, Role.role_name == "supervisor")
    ) is not None
    query = select(Site).order_by(Site.name)
    if not include_inactive or not is_supervisor:
        query = query.where(Site.is_active.is_(True))
    if not is_supervisor:
        query = query.join(Inspection, Inspection.site_id == Site.id).where(
            Inspection.assignee_id == user.id
        ).distinct()
    return list(db.scalars(query).all())


@router.post("", response_model=SiteRead, status_code=status.HTTP_201_CREATED)
def create_site(payload: SiteCreate, supervisor: RequireSupervisor, db: DbSession) -> Site:
    site = Site(
        name=payload.name.strip(),
        address=payload.address.strip(),
        description=payload.description,
    )
    db.add(site)
    db.flush()
    record_audit(db, supervisor.id, "site_created", "site", str(site.id))
    db.commit()
    db.refresh(site)
    return site


@router.patch("/{site_id}", response_model=SiteRead)
def update_site(
    site_id: uuid.UUID,
    payload: SiteUpdate,
    supervisor: RequireSupervisor,
    db: DbSession,
) -> Site:
    site = db.get(Site, site_id)
    if site is None:
        raise HTTPException(status_code=404, detail="Site not found")
    changes = payload.model_dump(exclude_unset=True)
    for field in ("name", "address", "description", "is_active"):
        if field in changes:
            value = changes[field]
            setattr(site, field, value.strip() if field in {"name", "address"} and value else value)
    record_audit(db, supervisor.id, "site_updated", "site", str(site.id), changes)
    db.commit()
    db.refresh(site)
    return site
