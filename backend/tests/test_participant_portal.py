"""Participant email-code login and registration self-service."""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import BackgroundTasks, HTTPException
from pydantic import ValidationError

from app.api import participant_portal
from app.core.security import create_access_token, decode_token
from app.models.event import EventStatus
from app.models.participant import RegistrationStatus
from app.schemas.participant import (
    ParticipantPortalCodeRequest,
    ParticipantPortalCodeVerify,
    ParticipantPortalUpdate,
)
from tests.conftest import make_event, make_participant

pytestmark = pytest.mark.asyncio


class _Request:
    client = SimpleNamespace(host="127.0.0.1")
    headers = {}


async def test_email_code_logs_in_and_lists_all_matching_registrations(db, client, monkeypatch):
    participant_portal._code_request_limiter.reset()
    participant_portal._code_verify_limiter.reset()
    email = f"portal-{uuid.uuid4().hex[:8]}@example.com"
    first_event = await make_event(db, "First event")
    second_event = await make_event(db, "Second event")
    first = await make_participant(db, first_event.id, "Rae", "One", email=email)
    second = await make_participant(db, second_event.id, "Rae", "Two", email=email.upper())
    await make_participant(db, second_event.id, "Other", "Person")

    sent = {}

    def fake_send(to_email, code, language):
        sent.update(to_email=to_email, code=code, language=language)
        return True

    monkeypatch.setattr(participant_portal, "send_participant_login_code_email", fake_send)
    await db.commit()
    result = await client.post(
        "/api/participant-portal/request-code",
        json={"email": email, "language": "de"},
    )
    assert result.status_code == 200
    assert "request has been accepted" in result.json()["detail"]
    assert sent["to_email"] == email
    assert len(sent["code"]) == 6

    response = await client.post(
        "/api/participant-portal/verify-code",
        json={"email": email, "code": sent["code"]},
    )
    assert response.status_code == 200
    access_token = response.json()["access_token"]
    claims = decode_token(access_token)
    assert claims["sub"] == email
    assert claims["role"] == "participant"

    registrations = await client.get(
        "/api/participant-portal/registrations",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    assert registrations.status_code == 200
    assert {row["id"] for row in registrations.json()} == {str(first.id), str(second.id)}
    assert {
        row["event"]["name"] for row in registrations.json()
    } == {"First event", "Second event"}


async def test_code_expires_and_is_single_use(db, monkeypatch):
    participant_portal._code_request_limiter.reset()
    participant_portal._code_verify_limiter.reset()
    email = f"expired-{uuid.uuid4().hex[:8]}@example.com"
    event = await make_event(db)
    await make_participant(db, event.id, email=email)
    sent = {}
    monkeypatch.setattr(
        participant_portal,
        "send_participant_login_code_email",
        lambda _email, code, _language: sent.update(code=code) or True,
    )
    background_tasks = BackgroundTasks()
    await participant_portal.request_code(
        _Request(), background_tasks, ParticipantPortalCodeRequest(email=email), db
    )
    await background_tasks()
    challenge = await db.get(participant_portal.ParticipantLoginCode, email)
    challenge.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
    await db.flush()

    with pytest.raises(HTTPException) as error:
        await participant_portal.verify_code(
            _Request(),
            ParticipantPortalCodeVerify(email=email, code=sent["code"]),
            db,
        )
    assert error.value.status_code == 401
    assert await db.get(participant_portal.ParticipantLoginCode, email) is None


async def test_participant_updates_only_their_registration_fields(db):
    email = f"owner-{uuid.uuid4().hex[:8]}@example.com"
    event = await make_event(db)
    owned = await make_participant(db, event.id, email=email)
    other = await make_participant(db, event.id)

    updated = await participant_portal.update_my_registration(
        participant_id=owned.id,
        data=ParticipantPortalUpdate(group_code="FRIENDS-42", message="No nuts"),
        email=email,
        db=db,
    )
    assert owned.group_code == "FRIENDS-42"
    assert owned.message == "No nuts"
    assert len(updated) == 1

    with pytest.raises(HTTPException) as error:
        await participant_portal.update_my_registration(
            participant_id=other.id,
            data=ParticipantPortalUpdate(message="not mine"),
            email=email,
            db=db,
        )
    assert error.value.status_code == 404

    event.status = EventStatus.CLOSED
    await db.flush()
    with pytest.raises(HTTPException) as error:
        await participant_portal.update_my_registration(
            participant_id=owned.id,
            data=ParticipantPortalUpdate(message="too late"),
            email=email,
            db=db,
        )
    assert error.value.status_code == 403
    assert error.value.detail == {"key": "errors.participant_portal.registration_closed"}

    with pytest.raises(ValidationError):
        ParticipantPortalUpdate.model_validate({"registration_status": RegistrationStatus.CANCELLED.value})
    with pytest.raises(ValidationError):
        ParticipantPortalUpdate.model_validate({"email": "changed@example.com"})


async def test_participant_can_only_cancel_their_own_registration_after_close(
    db, client, monkeypatch,
):
    email = f"cancel-{uuid.uuid4().hex[:8]}@example.com"
    event = await make_event(db)
    event.status = EventStatus.CLOSED
    owned = await make_participant(db, event.id, email=email)
    other = await make_participant(db, event.id)
    await db.commit()

    async def no_op_publish(*_args, **_kwargs):
        return None

    monkeypatch.setattr(
        participant_portal,
        "publish_participant_board_change",
        no_op_publish,
    )
    headers = {
        "Authorization": f"Bearer {create_access_token(email, 'participant')}"
    }

    response = await client.post(
        f"/api/participant-portal/registrations/{owned.id}/cancel",
        headers=headers,
    )
    assert response.status_code == 200
    own_registration = next(
        row for row in response.json() if row["id"] == str(owned.id)
    )
    assert own_registration["participant"]["registration_status"] == "cancelled"

    repeated = await client.post(
        f"/api/participant-portal/registrations/{owned.id}/cancel",
        headers=headers,
    )
    assert repeated.status_code == 200

    other_response = await client.post(
        f"/api/participant-portal/registrations/{other.id}/cancel",
        headers=headers,
    )
    assert other_response.status_code == 404
    await db.refresh(other)
    assert other.registration_status == RegistrationStatus.CONFIRMED
