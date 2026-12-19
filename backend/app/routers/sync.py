import uuid

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import select

from app.audit import record_audit
from app.dependencies import CurrentUser, DbSession, RequireSupervisor
from app.models import (
    Inspection,
    InspectionResponse,
    InspectionStatus,
    SyncHistory,
    SyncOperation,
    User,
)
from app.routers.inspections import load_inspection, to_inspection_read, validate_responses
from app.schemas import ConflictResolutionRequest, SyncBatchRequest, SyncHistoryRead, SyncInspectionPayload

router = APIRouter(prefix="/api/sync", tags=["synchronization"])


def _result(operation_id: uuid.UUID, status: str, **details: object) -> dict:
    return {"operation_id": str(operation_id), "status": status, **details}


@router.post("/operations")
def push_operations(payload: SyncBatchRequest, user: CurrentUser, db: DbSession) -> dict:
    operation_ids = [operation.operation_id for operation in payload.operations]
    if len(set(operation_ids)) != len(operation_ids):
        raise HTTPException(status_code=422, detail="A batch cannot contain duplicate operation IDs")

    results = []
    for operation in payload.operations:
        existing = db.get(SyncOperation, operation.operation_id)
        if existing is not None:
            if existing.user_id != user.id:
                results.append(_result(operation.operation_id, "failed", error="Operation ID already belongs to another user"))
            else:
                results.append(existing.result)
            continue

        try:
            inspection = db.scalar(
                select(Inspection)
                .where(Inspection.id == operation.inspection_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            if inspection is None or inspection.assignee_id != user.id or inspection.archived_at is not None:
                raise HTTPException(status_code=404, detail="Assigned inspection not found")
            if inspection.status in {InspectionStatus.SUBMITTED.value, InspectionStatus.APPROVED.value}:
                raise HTTPException(status_code=409, detail="Inspection is not editable in its current state")

            if operation.base_version != inspection.version:
                current = load_inspection(db, inspection.id)
                outcome = _result(
                    operation.operation_id,
                    "conflict",
                    inspection_id=str(inspection.id),
                    server_version=inspection.version,
                    server_record=to_inspection_read(current).model_dump(mode="json"),
                )
                db.add(
                    SyncOperation(
                        operation_id=operation.operation_id,
                        user_id=user.id,
                        inspection_id=inspection.id,
                        status="conflict",
                        request_payload=operation.payload.model_dump(mode="json"),
                        result=outcome,
                    )
                )
                db.add(
                    SyncHistory(
                        operation_id=operation.operation_id,
                        user_id=user.id,
                        inspection_id=inspection.id,
                        status="conflict",
                        detail={"base_version": operation.base_version, "server_version": inspection.version},
                    )
                )
                db.commit()
                results.append(outcome)
                continue

            responses = [item.model_dump() for item in operation.payload.responses]
            validate_responses(
                db,
                inspection,
                responses,
                require_all=False,
            )
            if operation.payload.submit and inspection.status != InspectionStatus.IN_PROGRESS.value:
                raise HTTPException(status_code=409, detail="Only an in-progress inspection can be submitted")
            for item in operation.payload.responses:
                response = db.scalar(
                    select(InspectionResponse).where(
                        InspectionResponse.inspection_id == inspection.id,
                        InspectionResponse.question_id == item.question_id,
                    )
                )
                if response is None:
                    db.add(
                        InspectionResponse(
                            inspection_id=inspection.id,
                            question_id=item.question_id,
                            value=item.value,
                        )
                    )
                else:
                    response.value = item.value
            inspection.observations = operation.payload.observations
            if operation.payload.submit:
                db.flush()
                all_responses = db.scalars(
                    select(InspectionResponse).where(InspectionResponse.inspection_id == inspection.id)
                ).all()
                validate_responses(
                    db,
                    inspection,
                    [
                        {"question_id": item.question_id, "value": item.value}
                        for item in all_responses
                    ],
                    require_all=True,
                )
                inspection.status = InspectionStatus.SUBMITTED.value
            elif inspection.status in {InspectionStatus.ASSIGNED.value, InspectionStatus.REJECTED.value}:
                inspection.status = InspectionStatus.IN_PROGRESS.value
            inspection.version += 1
            inspection.local_updated_at = operation.payload.local_updated_at
            record_audit(
                db,
                user.id,
                "inspection_submitted" if operation.payload.submit else "inspection_synchronized",
                "inspection",
                str(inspection.id),
                {"operation_id": str(operation.operation_id), "new_version": inspection.version},
            )
            db.flush()
            updated = to_inspection_read(load_inspection(db, inspection.id))
            outcome = _result(
                operation.operation_id,
                "synced",
                inspection_id=str(inspection.id),
                server_version=inspection.version,
                server_record=updated.model_dump(mode="json"),
            )
            db.add(
                SyncOperation(
                    operation_id=operation.operation_id,
                    user_id=user.id,
                    inspection_id=inspection.id,
                    status="synced",
                    request_payload=operation.payload.model_dump(mode="json"),
                    result=outcome,
                )
            )
            db.add(
                SyncHistory(
                    operation_id=operation.operation_id,
                    user_id=user.id,
                    inspection_id=inspection.id,
                    status="synced",
                    detail={"server_version": inspection.version},
                )
            )
            db.commit()
            results.append(outcome)
        except HTTPException as exc:
            db.rollback()
            inspection_reference = (
                operation.inspection_id
                if db.get(Inspection, operation.inspection_id) is not None
                else None
            )
            outcome = _result(
                operation.operation_id,
                "failed",
                inspection_id=str(operation.inspection_id),
                error=exc.detail,
            )
            db.add(
                SyncOperation(
                    operation_id=operation.operation_id,
                    user_id=user.id,
                    inspection_id=inspection_reference,
                    status="failed",
                    request_payload=operation.payload.model_dump(mode="json"),
                    result=outcome,
                )
            )
            db.add(
                SyncHistory(
                    operation_id=operation.operation_id,
                    user_id=user.id,
                    inspection_id=inspection_reference,
                    status="failed",
                    detail={"error": str(exc.detail)},
                )
            )
            db.commit()
            results.append(outcome)
    return {"results": results}


@router.post("/operations/{operation_id}/resolve")
def resolve_conflict(
    operation_id: uuid.UUID,
    payload: ConflictResolutionRequest,
    supervisor: RequireSupervisor,
    db: DbSession,
) -> dict:
    operation = db.get(SyncOperation, operation_id)
    if operation is None or operation.status != "conflict" or operation.inspection_id is None:
        raise HTTPException(status_code=404, detail="Open synchronization conflict not found")
    inspection = db.scalar(
        select(Inspection)
        .where(Inspection.id == operation.inspection_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if inspection is None:
        raise HTTPException(status_code=404, detail="Inspection not found")
    if payload.expected_version != inspection.version:
        raise HTTPException(
            status_code=409,
            detail={"message": "Inspection changed during conflict review", "current_version": inspection.version},
        )

    if payload.choice == "client":
        if inspection.status in {InspectionStatus.SUBMITTED.value, InspectionStatus.APPROVED.value}:
            raise HTTPException(status_code=409, detail="Inspection is no longer editable")
        requested = payload.merged_payload or SyncInspectionPayload.model_validate(operation.request_payload)
        response_values = [item.model_dump() for item in requested.responses]
        validate_responses(db, inspection, response_values, require_all=False)
        for item in requested.responses:
            response = db.scalar(
                select(InspectionResponse).where(
                    InspectionResponse.inspection_id == inspection.id,
                    InspectionResponse.question_id == item.question_id,
                )
            )
            if response is None:
                db.add(
                    InspectionResponse(
                        inspection_id=inspection.id,
                        question_id=item.question_id,
                        value=item.value,
                    )
                )
            else:
                response.value = item.value
        inspection.observations = requested.observations
        if requested.submit:
            db.flush()
            all_responses = db.scalars(
                select(InspectionResponse).where(InspectionResponse.inspection_id == inspection.id)
            ).all()
            validate_responses(
                db,
                inspection,
                [{"question_id": item.question_id, "value": item.value} for item in all_responses],
                require_all=True,
            )
            if inspection.status != InspectionStatus.IN_PROGRESS.value:
                raise HTTPException(status_code=409, detail="Only an in-progress inspection can be submitted")
            inspection.status = InspectionStatus.SUBMITTED.value
        elif inspection.status in {InspectionStatus.ASSIGNED.value, InspectionStatus.REJECTED.value}:
            inspection.status = InspectionStatus.IN_PROGRESS.value
        inspection.local_updated_at = requested.local_updated_at
        inspection.version += 1
        record_audit(
            db,
            supervisor.id,
            "sync_conflict_resolved_client",
            "inspection",
            str(inspection.id),
            {"operation_id": str(operation_id), "new_version": inspection.version},
        )
        operation.status = "resolved_client"
        db.flush()
        operation.result = _result(
            operation_id,
            "synced",
            resolution="client",
            inspection_id=str(inspection.id),
            server_version=inspection.version,
            server_record=to_inspection_read(load_inspection(db, inspection.id)).model_dump(mode="json"),
        )
        result_status = "resolved_client"
    else:
        record_audit(
            db,
            supervisor.id,
            "sync_conflict_resolved_server",
            "inspection",
            str(inspection.id),
            {"operation_id": str(operation_id)},
        )
        operation.status = "resolved_server"
        operation.result = _result(
            operation_id,
            "synced",
            resolution="server",
            inspection_id=str(inspection.id),
            server_version=inspection.version,
            server_record=to_inspection_read(load_inspection(db, inspection.id)).model_dump(mode="json"),
        )
        result_status = "resolved_server"

    db.add(
        SyncHistory(
            operation_id=operation_id,
            user_id=supervisor.id,
            inspection_id=inspection.id,
            status=result_status,
            detail={"choice": payload.choice, "version": inspection.version},
        )
    )
    db.commit()
    return operation.result


@router.get("/operations/{operation_id}")
def get_sync_operation(operation_id: uuid.UUID, user: CurrentUser, db: DbSession) -> dict:
    operation = db.get(SyncOperation, operation_id)
    if operation is None:
        raise HTTPException(status_code=404, detail="Synchronization operation not found")
    if operation.user_id != user.id and "supervisor" not in {role.role_name for role in user.roles}:
        raise HTTPException(status_code=404, detail="Synchronization operation not found")
    return {**operation.result, "operation_status": operation.status}


@router.get("/history", response_model=list[SyncHistoryRead])
def sync_history(
    user: CurrentUser,
    db: DbSession,
    limit: int = Query(default=50, ge=1, le=200),
) -> list[SyncHistoryRead]:
    is_supervisor = "supervisor" in {role.role_name for role in user.roles}
    query = select(SyncHistory).order_by(SyncHistory.created_at.desc()).limit(limit)
    if not is_supervisor:
        query = query.where(SyncHistory.user_id == user.id)
    rows = db.scalars(query).all()
    return [
        SyncHistoryRead(
            operation_id=row.operation_id,
            inspection_id=row.inspection_id,
            status=row.status,
            detail=row.detail,
            created_at=row.created_at,
        )
        for row in rows
    ]


@router.get("/conflicts")
def list_conflicts(_supervisor: RequireSupervisor, db: DbSession) -> list[dict]:
    rows = db.execute(
        select(SyncOperation, User.full_name, Inspection.title, Inspection.version)
        .join(User, User.id == SyncOperation.user_id)
        .join(Inspection, Inspection.id == SyncOperation.inspection_id)
        .where(SyncOperation.status == "conflict")
        .order_by(SyncOperation.created_at)
    ).all()
    return [
        {
            "operation_id": str(operation.operation_id),
            "user_name": full_name,
            "inspection_id": str(operation.inspection_id),
            "inspection_title": title,
            "server_version": version,
            "created_at": operation.created_at.isoformat(),
            "server_record": operation.result.get("server_record"),
            "submitted_payload": operation.request_payload,
        }
        for operation, full_name, title, version in rows
    ]
