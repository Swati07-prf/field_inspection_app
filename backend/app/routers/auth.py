from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select

from app.audit import record_audit
from app.dependencies import CurrentUser, DbSession, get_token_claims
from app.models import RevokedToken, Role, User
from app.schemas import LoginRequest, TokenResponse, UserRead
from app.security import create_access_token, password_hasher, verify_password

router = APIRouter(prefix="/api/auth", tags=["authentication"])
_dummy_password_hash = password_hasher.hash("not-a-valid-user-password")


def user_read(user: User, db: DbSession) -> UserRead:
    role_name = db.scalar(select(Role.role_name).where(Role.id == user.role_id))
    return UserRead(
        id=user.id,
        full_name=user.full_name,
        email=user.email,
        role=role_name or "",
        is_active=user.is_active,
        created_at=user.created_at,
    )


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, db: DbSession) -> TokenResponse:
    user = db.scalar(select(User).where(User.email == payload.email.lower()))
    password_hash = user.password_hash if user else _dummy_password_hash
    valid_password = verify_password(payload.password, password_hash)
    if user is None or not valid_password or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    access_token, _, expires_at = create_access_token(user.id)
    record_audit(db, user.id, "login", "user", str(user.id))
    db.commit()
    expires_in = max(0, int((expires_at - datetime.now(timezone.utc)).total_seconds()))
    return TokenResponse(access_token=access_token, expires_in=expires_in)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    user: CurrentUser,
    claims: Annotated[dict, Depends(get_token_claims)],
    db: DbSession,
):
    token_id = claims["jti"]
    revoked_at = datetime.now(timezone.utc)
    expires_at = datetime.fromtimestamp(claims["exp"], timezone.utc)
    if db.get(RevokedToken, token_id) is None:
        db.add(RevokedToken(jti=token_id, user_id=user.id, expires_at=expires_at, revoked_at=revoked_at))
        record_audit(db, user.id, "logout", "user", str(user.id))
        db.commit()
    return None


@router.get("/me", response_model=UserRead)
def get_me(user: CurrentUser, db: DbSession) -> UserRead:
    return user_read(user, db)
