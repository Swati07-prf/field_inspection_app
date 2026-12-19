import argparse
import os

from sqlalchemy import select

from app.audit import record_audit
from app.database import SessionLocal
from app.models import Role, User
from app.security import hash_password


def main() -> None:
    parser = argparse.ArgumentParser(description="Provision or reset the initial supervisor account.")
    parser.add_argument(
        "--reset-password",
        action="store_true",
        help="Replace the existing supervisor password with INITIAL_SUPERVISOR_PASSWORD.",
    )
    arguments = parser.parse_args()

    email = os.getenv("INITIAL_SUPERVISOR_EMAIL", "").strip().lower()
    password = os.getenv("INITIAL_SUPERVISOR_PASSWORD", "")
    full_name = os.getenv("INITIAL_SUPERVISOR_NAME", "System Supervisor").strip()
    if not email or not password or len(password) < 12:
        raise SystemExit(
            "Set INITIAL_SUPERVISOR_EMAIL and INITIAL_SUPERVISOR_PASSWORD "
            "(at least 12 characters) before running this command."
        )

    with SessionLocal() as db:
        role = db.scalar(select(Role).where(Role.role_name == "supervisor"))
        if role is None:
            raise SystemExit("Supervisor role is missing; run Alembic migrations first.")
        existing = db.scalar(select(User).where(User.email == email))
        if existing is not None:
            if not arguments.reset_password:
                print(f"Supervisor account already exists: {email}")
                return
            if existing.role_id != role.id or not existing.is_active:
                raise SystemExit("The configured account is not an active supervisor.")
            existing.password_hash = hash_password(password)
            record_audit(db, existing.id, "supervisor_password_reset", "user", str(existing.id))
            db.commit()
            print(f"Updated supervisor password: {email}")
            return
        user = User(
            email=email,
            full_name=full_name,
            password_hash=hash_password(password),
            primary_role=role,
            roles=[role],
            is_active=True,
        )
        db.add(user)
        db.commit()
        print(f"Created supervisor account: {email}")


if __name__ == "__main__":
    main()
