import uuid

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import func, select

from app.audit import record_audit
from app.dependencies import CurrentUser, DbSession, RequireSupervisor
from app.models import Inspection, InspectionQuestion, InspectionResponse, InspectionTemplate
from app.schemas import QuestionCreate, TemplateCreate, TemplateRead, TemplateUpdate

router = APIRouter(prefix="/api/templates", tags=["inspection templates"])


@router.get("", response_model=list[TemplateRead])
def list_templates(user: CurrentUser, db: DbSession) -> list[InspectionTemplate]:
    query = select(InspectionTemplate).order_by(InspectionTemplate.name)
    if not any(role.role_name == "supervisor" for role in user.roles):
        query = (
            query.join(Inspection, Inspection.template_id == InspectionTemplate.id)
            .where(Inspection.assignee_id == user.id, Inspection.archived_at.is_(None))
            .distinct()
        )
    return list(db.scalars(query).unique().all())


@router.post("", response_model=TemplateRead, status_code=status.HTTP_201_CREATED)
def create_template(
    payload: TemplateCreate,
    supervisor: RequireSupervisor,
    db: DbSession,
) -> InspectionTemplate:
    template = InspectionTemplate(name=payload.name.strip(), description=payload.description)
    db.add(template)
    db.flush()
    record_audit(db, supervisor.id, "template_created", "template", str(template.id))
    db.commit()
    return db.scalar(
        select(InspectionTemplate).where(InspectionTemplate.id == template.id)
    )


@router.post("/{template_id}/questions", response_model=TemplateRead)
def add_question(
    template_id: uuid.UUID,
    payload: QuestionCreate,
    supervisor: RequireSupervisor,
    db: DbSession,
) -> InspectionTemplate:
    template = db.get(InspectionTemplate, template_id)
    if template is None:
        raise HTTPException(status_code=404, detail="Inspection template not found")
    question = InspectionQuestion(
        template_id=template.id,
        prompt=payload.prompt.strip(),
        question_type=payload.question_type,
        options=payload.options,
        required=payload.required,
        position=payload.position,
    )
    db.add(question)
    db.flush()
    record_audit(db, supervisor.id, "template_question_added", "template", str(template.id))
    db.commit()
    return db.scalar(select(InspectionTemplate).where(InspectionTemplate.id == template.id))


@router.patch("/{template_id}", response_model=TemplateRead)
def update_template(
    template_id: uuid.UUID,
    payload: TemplateUpdate,
    supervisor: RequireSupervisor,
    db: DbSession,
) -> InspectionTemplate:
    template = db.get(InspectionTemplate, template_id)
    if template is None:
        raise HTTPException(status_code=404, detail="Inspection template not found")
    changes = payload.model_dump(exclude_unset=True)
    for field, value in changes.items():
        setattr(template, field, value.strip() if field == "name" and value else value)
    record_audit(db, supervisor.id, "template_updated", "template", str(template.id), changes)
    db.commit()
    return db.scalar(select(InspectionTemplate).where(InspectionTemplate.id == template.id))


@router.delete("/{template_id}/questions/{question_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_question(
    template_id: uuid.UUID,
    question_id: uuid.UUID,
    supervisor: RequireSupervisor,
    db: DbSession,
) -> None:
    question = db.scalar(
        select(InspectionQuestion).where(
            InspectionQuestion.id == question_id,
            InspectionQuestion.template_id == template_id,
        )
    )
    if question is None:
        raise HTTPException(status_code=404, detail="Inspection question not found")
    response_count = db.scalar(
        select(func.count(InspectionResponse.id)).where(InspectionResponse.question_id == question.id)
    )
    if response_count:
        raise HTTPException(status_code=409, detail="Questions with saved responses cannot be deleted")
    db.delete(question)
    record_audit(db, supervisor.id, "template_question_deleted", "template", str(template_id))
    db.commit()
