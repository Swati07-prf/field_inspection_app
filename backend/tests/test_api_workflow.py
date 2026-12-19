import uuid
from types import SimpleNamespace

from app.routers import attachments as attachment_router


def auth_headers(client, email, password):
    response = client.post("/api/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def create_assignment(client, identifiers, supervisor_headers, *, assignee_id=None, include_template=True):
    response = client.post(
        "/api/inspections",
        json={
            "site_id": str(identifiers["site"]),
            "template_id": str(identifiers["template"]) if include_template else None,
            "assignee_id": str(assignee_id or identifiers["staff"]),
            "title": "Quarterly barrier inspection",
        },
        headers=supervisor_headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_staff_cannot_manage_users_or_read_another_inspectors_records(api_client):
    client, identifiers = api_client
    supervisor_headers = auth_headers(
        client, "supervisor@example.com", "Supervisor-Test-Password-01"
    )
    staff_headers = auth_headers(
        client, "inspector@example.com", "Inspector-Test-Password-01"
    )
    own = create_assignment(client, identifiers, supervisor_headers)
    other = create_assignment(
        client,
        identifiers,
        supervisor_headers,
        assignee_id=identifiers["other_staff"],
        include_template=False,
    )
    other_staff_headers = auth_headers(client, "other@example.org", "Other-Inspector-Password-01")

    assert client.get("/api/users", headers=staff_headers).status_code == 403
    assert client.get("/api/inspections", headers=staff_headers).json()[0]["id"] == own["id"]
    assert client.get(f"/api/inspections/{other['id']}", headers=staff_headers).status_code == 404
    assert [item["id"] for item in client.get("/api/templates", headers=staff_headers).json()] == [
        str(identifiers["template"])
    ]
    assert client.get("/api/templates", headers=other_staff_headers).json() == []


def test_inspection_requires_checklist_and_can_be_approved(api_client, monkeypatch, tmp_path):
    client, identifiers = api_client
    monkeypatch.setattr(attachment_router, "get_settings", lambda: SimpleNamespace(upload_dir=tmp_path))
    supervisor_headers = auth_headers(client, "supervisor@example.com", "Supervisor-Test-Password-01")
    staff_headers = auth_headers(client, "inspector@example.com", "Inspector-Test-Password-01")
    inspection = create_assignment(client, identifiers, supervisor_headers)
    inspection_id = inspection["id"]
    attachment_operation_id = str(uuid.uuid4())
    attachment = client.post(
        f"/api/inspections/{inspection_id}/attachments",
        headers={**staff_headers, "Idempotency-Key": attachment_operation_id},
        files={"file": ("barrier.pdf", b"%PDF-1.7\ninspection evidence", "application/pdf")},
    )
    assert attachment.status_code == 201, attachment.text

    started = client.post(f"/api/inspections/{inspection_id}/start", headers=staff_headers)
    assert started.status_code == 200
    assert started.json()["status"] == "in_progress"
    version = started.json()["version"]

    missing_response = client.post(f"/api/inspections/{inspection_id}/submit", headers=staff_headers)
    assert missing_response.status_code == 422

    saved = client.patch(
        f"/api/inspections/{inspection_id}",
        headers=staff_headers,
        json={
            "base_version": version,
            "observations": "Barrier secure at inspection time.",
            "responses": [{"question_id": str(identifiers["question"]), "value": True}],
        },
    )
    assert saved.status_code == 200, saved.text
    submitted = client.post(f"/api/inspections/{inspection_id}/submit", headers=staff_headers)
    assert submitted.status_code == 200
    assert submitted.json()["status"] == "submitted"

    approved = client.post(f"/api/inspections/{inspection_id}/approve", headers=supervisor_headers)
    assert approved.status_code == 200
    assert approved.json()["status"] == "approved"
    replayed_attachment = client.post(
        f"/api/inspections/{inspection_id}/attachments",
        headers={**staff_headers, "Idempotency-Key": attachment_operation_id},
        files={"file": ("barrier.pdf", b"%PDF-1.7\ninspection evidence", "application/pdf")},
    )
    assert replayed_attachment.status_code == 201
    assert replayed_attachment.json()["id"] == attachment.json()["id"]
    blocked_attachment = client.post(
        f"/api/inspections/{inspection_id}/attachments",
        headers={**staff_headers, "Idempotency-Key": str(uuid.uuid4())},
        files={"file": ("barrier.pdf", b"%PDF-1.7\ninspection evidence", "application/pdf")},
    )
    assert blocked_attachment.status_code == 409
    locked = client.patch(
        f"/api/inspections/{inspection_id}",
        headers=staff_headers,
        json={"base_version": approved.json()["version"], "observations": "attempted overwrite"},
    )
    assert locked.status_code == 409
    unauthorized_reopen = client.post(
        f"/api/inspections/{inspection_id}/reopen",
        headers=staff_headers,
        json={"reason": "Additional review required"},
    )
    assert unauthorized_reopen.status_code == 403
    reopened = client.post(
        f"/api/inspections/{inspection_id}/reopen",
        headers=supervisor_headers,
        json={"reason": "Please verify the barrier measurements"},
    )
    assert reopened.status_code == 200
    assert reopened.json()["status"] == "in_progress"
    assert "barrier measurements" in reopened.json()["correction_notes"]


def test_sync_is_idempotent_and_supervisor_can_resolve_a_version_conflict(api_client):
    client, identifiers = api_client
    supervisor_headers = auth_headers(client, "supervisor@example.com", "Supervisor-Test-Password-01")
    staff_headers = auth_headers(client, "inspector@example.com", "Inspector-Test-Password-01")
    inspection = create_assignment(client, identifiers, supervisor_headers)
    inspection_id = inspection["id"]
    started = client.post(f"/api/inspections/{inspection_id}/start", headers=staff_headers).json()
    operation_id = str(uuid.uuid4())
    operation = {
        "operation_id": operation_id,
        "inspection_id": inspection_id,
        "base_version": started["version"],
        "payload": {
            "observations": "Saved offline by the inspector.",
            "responses": [],
            "local_updated_at": "2026-02-01T10:00:00Z",
            "submit": False,
        },
    }

    first = client.post("/api/sync/operations", headers=staff_headers, json={"operations": [operation]})
    replay = client.post("/api/sync/operations", headers=staff_headers, json={"operations": [operation]})
    assert first.status_code == replay.status_code == 200
    assert first.json() == replay.json()
    assert first.json()["results"][0]["status"] == "synced"
    assert first.json()["results"][0]["server_version"] == started["version"] + 1

    conflict_operation_id = str(uuid.uuid4())
    stale_operation = {**operation, "operation_id": conflict_operation_id}
    conflict = client.post(
        "/api/sync/operations",
        headers=staff_headers,
        json={"operations": [stale_operation]},
    )
    assert conflict.json()["results"][0]["status"] == "conflict"
    server_version = conflict.json()["results"][0]["server_version"]
    resolved = client.post(
        f"/api/sync/operations/{conflict_operation_id}/resolve",
        headers=supervisor_headers,
        json={"choice": "client", "expected_version": server_version},
    )
    assert resolved.status_code == 200, resolved.text
    assert resolved.json()["status"] == "synced"
    assert resolved.json()["server_record"]["observations"] == "Saved offline by the inspector."
