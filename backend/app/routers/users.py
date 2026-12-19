import uuid

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import func, select

from app.audit import record_audit
from app.dependencies import DbSession, RequireSupervisor
from app.models import Role, User
from app.schemas import UserCreate, UserRead, UserUpdate
from app.security import hash_password

router = APIRouter(prefix="/api/users", tags=["users"])


def to_user_read(user: User, role_name: str) -> UserRead:
    return UserRead(
        id=user.id,
        full_name=user.full_name,
        email=user.email,
        role=role_name,
        is_active=user.is_active,
        created_at=user.created_at,
    )


def get_role(db: DbSession, role_name: str) -> Role:
    role = db.scalar(select(Role).where(Role.role_name == role_name))
    if role is None:
        raise HTTPException(status_code=500, detail="Required role is not configured")
    return role


@router.get("", response_model=list[UserRead])
def list_users(_supervisor: RequireSupervisor, db: DbSession) -> list[UserRead]:
    users = db.scalars(select(User).order_by(User.full_name)).all()
    return [to_user_read(user, user.primary_role.role_name) for user in users]


@router.post("", response_model=UserRead, status_code=status.HTTP_201_CREATED)
def create_user(payload: UserCreate, supervisor: RequireSupervisor, db: DbSession) -> UserRead:
    email = str(payload.email).lower()
    if db.scalar(select(User.id).where(User.email == email)) is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email is already registered")
    role = get_role(db, payload.role)
    user = User(
        full_name=payload.full_name.strip(),
        email=email,
        password_hash=hash_password(payload.password),
        primary_role=role,
        roles=[role],
    )
    db.add(user)
    db.flush()
    record_audit(
        db,
        supervisor.id,
        "user_created",
        "user",
        str(user.id),
        {"email": email, "role": payload.role},
    )
    db.commit()
    db.refresh(user)
    return to_user_read(user, role.role_name)


@router.patch("/{user_id}", response_model=UserRead)
def update_user(
    user_id: uuid.UUID,
    payload: UserUpdate,
    supervisor: RequireSupervisor,
    db: DbSession,
) -> UserRead:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    changes = payload.model_dump(exclude_unset=True)
    if user.id == supervisor.id and changes.get("is_active") is False:
        raise HTTPException(status_code=400, detail="You cannot deactivate your own account")
    demoting_last_supervisor = (
        changes.get("role") == "staff"
        and user.primary_role.role_name == "supervisor"
        and user.is_active
    )
    deactivating_supervisor = changes.get("is_active") is False and user.primary_role.role_name == "supervisor"
    if deactivating_supervisor or demoting_last_supervisor:
        active_supervisors = db.scalar(
            select(func.count(User.id))
            .join(Role, User.role_id == Role.id)
            .where(Role.role_name == "supervisor", User.is_active.is_(True))
        )
        if active_supervisors <= 1:
            raise HTTPException(status_code=409, detail="At least one active supervisor must remain")
    if "full_name" in changes and changes["full_name"] is not None:
        user.full_name = changes["full_name"].strip()
    if "is_active" in changes and changes["is_active"] is not None:
        user.is_active = changes["is_active"]
    if changes.get("role") is not None:
        role = get_role(db, changes["role"])
        user.primary_role = role
        user.roles = [role]
    record_audit(
        db,
        supervisor.id,
        "user_updated",
        "user",
        str(user.id),
        {key: value for key, value in changes.items() if key != "password"},
    )
    db.commit()
    db.refresh(user)
    return to_user_read(user, user.primary_role.role_name)
