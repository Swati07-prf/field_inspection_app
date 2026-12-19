import uuid
from collections.abc import Callable
from typing import Annotated, Any

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import RevokedToken, Role, User, user_roles
from app.security import decode_access_token

bearer_scheme = HTTPBearer(auto_error=False)
DbSession = Annotated[Session, Depends(get_db)]


def get_token_claims(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    db: DbSession,
) -> dict[str, Any]:
    unauthorized = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication required",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if credentials is None:
        raise unauthorized
    try:
        claims = decode_access_token(credentials.credentials)
        user_id = uuid.UUID(claims["sub"])
        if db.get(RevokedToken, claims["jti"]) is not None:
            raise unauthorized
        if db.get(User, user_id) is None:
            raise unauthorized
        return claims
    except (jwt.InvalidTokenError, ValueError, KeyError) as exc:
        raise unauthorized from exc


def get_current_user(
    claims: Annotated[dict[str, Any], Depends(get_token_claims)],
    db: DbSession,
) -> User:
    user = db.get(User, uuid.UUID(claims["sub"]))
    if user is None or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account is inactive")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def require_roles(*allowed_roles: str) -> Callable[..., User]:
    def role_dependency(user: CurrentUser, db: DbSession) -> User:
        roles = db.scalars(
            select(Role.role_name)
            .join(user_roles, user_roles.c.role_id == Role.id)
            .where(user_roles.c.user_id == user.id)
        ).all()
        if not any(role in allowed_roles for role in roles):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions")
        return user

    return role_dependency


RequireSupervisor = Annotated[User, Depends(require_roles("supervisor"))]
RequireStaff = Annotated[User, Depends(require_roles("staff"))]
