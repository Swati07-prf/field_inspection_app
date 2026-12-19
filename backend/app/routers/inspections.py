import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.audit import record_audit
from app.dependencies import CurrentUser, DbSession, RequireSupervisor
from app.models import (
    Inspection,
    InspectionQuestion,
    InspectionResponse,
    InspectionStatus,
    InspectionTemplate,
    Role,
    Site,
    User,
    user_roles,
)
from app.schemas import InspectionCreate, InspectionRead, InspectionUpdate, ReopenRequest, ReviewRequest

router = APIRouter(prefix="/api/inspections", tags=["inspections"])


def has_role(user: User, role_name: str, db: Session) -> bool:
    return db.scalar(
        select(Role.id)
        .join(user_roles, user_roles.c.role_id == Role.id)
        .where(user_roles.c.user_id == user.id, Role.role_name == role_name)
    ) is not None


def load_inspection(db: Session, inspection_id: uuid.UUID, *, lock: bool = False) -> Inspection | None:
    query = (
        select(Inspection)
        .options(
            selectinload(Inspection.site),
            selectinload(Inspection.assignee),
            selectinload(Inspection.responses),
        )
        .where(Inspection.id == inspection_id)
    )
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    return db.scalar(query)


def to_inspection_read(inspection: Inspection) -> InspectionRead:
    return InspectionRead(
        id=inspection.id,
        site_id=inspection.site_id,
        site_name=inspection.site.name,
        site_address=inspection.site.address,
        site_description=inspection.site.description,
        template_id=inspection.template_id,
        assignee_id=inspection.assignee_id,
        assignee_name=inspection.assignee.full_name,
        title=inspection.title,
        status=inspection.status,
        observations=inspection.observations,
        correction_notes=inspection.correction_notes,
        version=inspection.version,
        updated_at=inspection.updated_at,
        responses=[
            {"question_id": response.question_id, "value": response.value}
            for response in inspection.responses
        ],
    )


def get_accessible_inspection(
    db: Session,
    inspection_id: uuid.UUID,
    user: User,
    *,
    lock: bool = False,
) -> Inspection:
    inspection = load_inspection(db, inspection_id, lock=lock)
    if inspection is None or inspection.archived_at is not None:
        raise HTTPException(status_code=404, detail="Inspection not found")
    if not has_role(user, "supervisor", db) and inspection.assignee_id != user.id:
        raise HTTPException(status_code=404, detail="Inspection not found")
    return inspection


def validate_responses(
    db: Session,
    inspection: Inspection,
    response_values: list[dict],
    *,
    require_all: bool,
) -> None:
    if inspection.template_id is None:
        if response_values:
            raise HTTPException(status_code=422, detail="This inspection has no checklist template")
        return
    questions = db.scalars(
        select(InspectionQuestion).where(InspectionQuestion.template_id == inspection.template_id)
    ).all()
    questions_by_id = {question.id: question for question in questions}
    received_ids = {item["question_id"] for item in response_values}
    if any(question_id not in questions_by_id for question_id in received_ids):
        raise HTTPException(status_code=422, detail="Response contains a question outside the assigned template")
    if require_all:
        for question in questions:
            if question.required and question.id not in received_ids:
                raise HTTPException(status_code=422, detail=f"Required question is unanswered: {question.prompt}")
    for item in response_values:
        question = questions_by_id[item["question_id"]]
        value = item["value"]
        if question.required and value is None:
            raise HTTPException(status_code=422, detail=f"Required question is unanswered: {question.prompt}")
        if value is None:
            continue
        valid = {
            "text": isinstance(value, str),
            "choice": isinstance(value, str) and value in question.options,
            "boolean": isinstance(value, bool),
            "number": isinstance(value, (int, float)) and not isinstance(value, bool),
        }.get(question.question_type, False)
        if not valid:
            raise HTTPException(status_code=422, detail=f"Invalid value for question: {question.prompt}")


@router.get("", response_model=list[InspectionRead])
def list_inspections(user: CurrentUser, db: DbSession) -> list[InspectionRead]:
    query = select(Inspection).where(Inspection.archived_at.is_(None)).options(
        selectinload(Inspection.site),
        selectinload(Inspection.assignee),
        selectinload(Inspection.responses),
    )
    if not has_role(user, "supervisor", db):
        query = query.where(Inspection.assignee_id == user.id)
    inspections = db.scalars(query.order_by(Inspection.updated_at.desc())).unique().all()
    return [to_inspection_read(inspection) for inspection in inspections]


@router.post("", response_model=InspectionRead, status_code=status.HTTP_201_CREATED)
def create_inspection(
    payload: InspectionCreate,
    supervisor: RequireSupervisor,
    db: DbSession,
) -> InspectionRead:
    site = db.get(Site, payload.site_id)
    assignee = db.get(User, payload.assignee_id)
    if site is None or not site.is_active:
        raise HTTPException(status_code=422, detail="Active site not found")
    if assignee is None or not assignee.is_active or not has_role(assignee, "staff", db):
        raise HTTPException(status_code=422, detail="An active staff inspector must be assigned")
    template = None
    if payload.template_id is not None:
        template = db.get(InspectionTemplate, payload.template_id)
        if template is None or not template.is_active:
            raise HTTPException(status_code=422, detail="Active inspection template not found")
    inspection = Inspection(
        site_id=site.id,
        template_id=template.id if template else None,
        assignee_id=assignee.id,
        created_by_id=supervisor.id,
        title=payload.title.strip(),
        status=InspectionStatus.ASSIGNED.value,
        observations="",
        version=1,
    )
    db.add(inspection)
    db.flush()
    record_audit(
        db,
        supervisor.id,
        "inspection_assigned",
        "inspection",
        str(inspection.id),
        {"assignee_id": str(assignee.id), "site_id": str(site.id)},
    )
    db.commit()
    return to_inspection_read(load_inspection(db, inspection.id))


@router.get("/{inspection_id}", response_model=InspectionRead)
def get_inspection(inspection_id: uuid.UUID, user: CurrentUser, db: DbSession) -> InspectionRead:
    return to_inspection_read(get_accessible_inspection(db, inspection_id, user))


@router.post("/{inspection_id}/start", response_model=InspectionRead)
def start_inspection(
    inspection_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
) -> InspectionRead:
    inspection = get_accessible_inspection(db, inspection_id, user, lock=True)
    if inspection.assignee_id != user.id or inspection.status not in {
        InspectionStatus.ASSIGNED.value,
        InspectionStatus.REJECTED.value,
    }:
        raise HTTPException(status_code=409, detail="Inspection cannot be started in its current state")
    inspection.status = InspectionStatus.IN_PROGRESS.value
    inspection.version += 1
    record_audit(db, user.id, "inspection_started", "inspection", str(inspection.id))
    db.commit()
    return to_inspection_read(load_inspection(db, inspection.id))


@router.patch("/{inspection_id}", response_model=InspectionRead)
def update_inspection(
    inspection_id: uuid.UUID,
    payload: InspectionUpdate,
    user: CurrentUser,
    db: DbSession,
) -> InspectionRead:
    inspection = get_accessible_inspection(db, inspection_id, user, lock=True)
    if inspection.assignee_id != user.id:
        raise HTTPException(status_code=403, detail="Only the assigned inspector can update this inspection")
    if inspection.status not in {
        InspectionStatus.ASSIGNED.value,
        InspectionStatus.IN_PROGRESS.value,
        InspectionStatus.REJECTED.value,
    }:
        raise HTTPException(status_code=409, detail="Inspection is not editable in its current state")
    if payload.base_version != inspection.version:
        raise HTTPException(
            status_code=409,
            detail={
                "message": "Inspection has changed on the server",
                "current_version": inspection.version,
                "updated_at": inspection.updated_at.isoformat(),
            },
        )
    if payload.responses is not None:
        validate_responses(
            db,
            inspection,
            [item.model_dump() for item in payload.responses],
            require_all=False,
        )
    if payload.title is not None:
        inspection.title = payload.title.strip()
    if payload.observations is not None:
        inspection.observations = payload.observations
    if payload.responses is not None:
        for item in payload.responses:
            response = db.scalar(
                select(InspectionResponse).where(
                    InspectionResponse.inspection_id == inspection.id,
                    InspectionResponse.question_id == item.question_id,
                )
            )
            if response is None:
                response = InspectionResponse(
                    inspection_id=inspection.id,
                    question_id=item.question_id,
                    value=item.value,
                )
                db.add(response)
            else:
                response.value = item.value
    if inspection.status in {InspectionStatus.ASSIGNED.value, InspectionStatus.REJECTED.value}:
        inspection.status = InspectionStatus.IN_PROGRESS.value
    inspection.version += 1
    inspection.local_updated_at = datetime.now(timezone.utc)
    record_audit(db, user.id, "inspection_updated", "inspection", str(inspection.id))
    db.commit()
    return to_inspection_read(load_inspection(db, inspection.id))


@router.post("/{inspection_id}/submit", response_model=InspectionRead)
def submit_inspection(inspection_id: uuid.UUID, user: CurrentUser, db: DbSession) -> InspectionRead:
    inspection = get_accessible_inspection(db, inspection_id, user, lock=True)
    if inspection.assignee_id != user.id:
        raise HTTPException(status_code=403, detail="Only the assigned inspector can submit this inspection")
    if inspection.status != InspectionStatus.IN_PROGRESS.value:
        raise HTTPException(status_code=409, detail="Only an in-progress inspection can be submitted")
    values = [
        {"question_id": response.question_id, "value": response.value}
        for response in inspection.responses
    ]
    validate_responses(db, inspection, values, require_all=True)
    inspection.status = InspectionStatus.SUBMITTED.value
    inspection.version += 1
    record_audit(db, user.id, "inspection_submitted", "inspection", str(inspection.id))
    db.commit()
    return to_inspection_read(load_inspection(db, inspection.id))


@router.post("/{inspection_id}/approve", response_model=InspectionRead)
def approve_inspection(
    inspection_id: uuid.UUID,
    supervisor: RequireSupervisor,
    db: DbSession,
) -> InspectionRead:
    inspection = get_accessible_inspection(db, inspection_id, supervisor, lock=True)
    if inspection.status != InspectionStatus.SUBMITTED.value:
        raise HTTPException(status_code=409, detail="Only submitted inspections can be approved")
    inspection.status = InspectionStatus.APPROVED.value
    inspection.version += 1
    record_audit(db, supervisor.id, "inspection_approved", "inspection", str(inspection.id))
    db.commit()
    return to_inspection_read(load_inspection(db, inspection.id))


@router.post("/{inspection_id}/reject", response_model=InspectionRead)
def reject_inspection(
    inspection_id: uuid.UUID,
    payload: ReviewRequest,
    supervisor: RequireSupervisor,
    db: DbSession,
) -> InspectionRead:
    if not payload.correction_notes or not payload.correction_notes.strip():
        raise HTTPException(status_code=422, detail="Correction instructions are required")
    inspection = get_accessible_inspection(db, inspection_id, supervisor, lock=True)
    if inspection.status != InspectionStatus.SUBMITTED.value:
        raise HTTPException(status_code=409, detail="Only submitted inspections can be rejected")
    inspection.status = InspectionStatus.REJECTED.value
    inspection.correction_notes = payload.correction_notes.strip()
    inspection.version += 1
    record_audit(
        db,
        supervisor.id,
        "inspection_rejected",
        "inspection",
        str(inspection.id),
        {"correction_notes": inspection.correction_notes},
    )
    db.commit()
    return to_inspection_read(load_inspection(db, inspection.id))


@router.post("/{inspection_id}/reopen", response_model=InspectionRead)
def reopen_inspection(
    inspection_id: uuid.UUID,
    payload: ReopenRequest,
    supervisor: RequireSupervisor,
    db: DbSession,
) -> InspectionRead:
    inspection = get_accessible_inspection(db, inspection_id, supervisor, lock=True)
    if inspection.status != InspectionStatus.APPROVED.value:
        raise HTTPException(status_code=409, detail="Only approved inspections can be reopened")
    inspection.status = InspectionStatus.IN_PROGRESS.value
    inspection.correction_notes = f"Reopened by supervisor: {payload.reason.strip()}"
    inspection.version += 1
    record_audit(
        db,
        supervisor.id,
        "inspection_reopened",
        "inspection",
        str(inspection.id),
        {"reason": payload.reason.strip()},
    )
    db.commit()
    return to_inspection_read(load_inspection(db, inspection.id))


@router.delete("/{inspection_id}", status_code=status.HTTP_204_NO_CONTENT)
def archive_inspection(
    inspection_id: uuid.UUID,
    supervisor: RequireSupervisor,
    db: DbSession,
) -> None:
    inspection = get_accessible_inspection(db, inspection_id, supervisor, lock=True)
    if inspection.status == InspectionStatus.APPROVED.value:
        raise HTTPException(status_code=409, detail="Approved inspections cannot be archived")
    inspection.archived_at = datetime.now(timezone.utc)
    inspection.version += 1
    record_audit(db, supervisor.id, "inspection_archived", "inspection", str(inspection.id))
    db.commit()
