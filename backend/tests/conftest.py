import os
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

os.environ.setdefault(
    "DATABASE_URL",
    os.environ.get(
        "TEST_DATABASE_URL",
        "postgresql+psycopg://field_inspection:local-only@127.0.0.1:5432/field_inspection",
    ),
)
os.environ.setdefault("JWT_SECRET_KEY", "test-signing-key-not-for-production-1234567890")
os.environ.setdefault("APP_ENV", "testing")

from app.database import Base, get_db
from app.main import app
from app.models import InspectionQuestion, InspectionTemplate, Role, Site, User
from app.security import hash_password


@pytest.fixture
def postgres_sessions():
    database_url = os.environ.get("TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("Set TEST_DATABASE_URL to a disposable PostgreSQL database to run API integration tests.")
    schema = f"test_{uuid.uuid4().hex}"
    admin_engine = create_engine(database_url)
    with admin_engine.begin() as connection:
        connection.exec_driver_sql(f'CREATE SCHEMA "{schema}"')
    engine = create_engine(database_url, connect_args={"options": f"-csearch_path={schema}"})
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, expire_on_commit=False)

    with factory() as session:
        supervisor_role = Role(role_name="supervisor", description="Test supervisor")
        staff_role = Role(role_name="staff", description="Test inspector")
        session.add_all([supervisor_role, staff_role])
        session.flush()
        supervisor = User(
            full_name="Test Supervisor",
            email="supervisor@example.com",
            password_hash=hash_password("Supervisor-Test-Password-01"),
            primary_role=supervisor_role,
            roles=[supervisor_role],
            is_active=True,
        )
        staff = User(
            full_name="Test Inspector",
            email="inspector@example.com",
            password_hash=hash_password("Inspector-Test-Password-01"),
            primary_role=staff_role,
            roles=[staff_role],
            is_active=True,
        )
        other_staff = User(
            full_name="Other Inspector",
            email="other@example.org",
            password_hash=hash_password("Other-Inspector-Password-01"),
            primary_role=staff_role,
            roles=[staff_role],
            is_active=True,
        )
        site = Site(name="Test site", address="1 Test Road", is_active=True)
        template = InspectionTemplate(name=f"Test form {schema}", is_active=True)
        template.questions.append(
            InspectionQuestion(
                prompt="Is the safety barrier intact?",
                question_type="boolean",
                options=[],
                required=True,
                position=0,
            )
        )
        session.add_all([supervisor, staff, other_staff, site, template])
        session.commit()
        identifiers = {
            "supervisor": supervisor.id,
            "staff": staff.id,
            "other_staff": other_staff.id,
            "site": site.id,
            "template": template.id,
            "question": template.questions[0].id,
        }

    try:
        yield factory, identifiers
    finally:
        engine.dispose()
        with admin_engine.begin() as connection:
            connection.exec_driver_sql(f'DROP SCHEMA "{schema}" CASCADE')
        admin_engine.dispose()


@pytest.fixture
def api_client(postgres_sessions):
    factory, identifiers = postgres_sessions

    def override_get_db():
        with factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as client:
        yield client, identifiers
    app.dependency_overrides.clear()


def bearer(client: TestClient, email: str, password: str) -> dict[str, str]:
    response = client.post("/api/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}
