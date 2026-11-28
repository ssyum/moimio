"""Email-code login and self-service registration management for participants."""

import hashlib
import hmac
import secrets
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_db
from app.core.config import get_settings
from app.core.email import send_participant_login_code_email
from app.core.logging import get_logger
from app.core.rate_limit import SlidingWindowLimiter, client_ip
from app.core.security import create_access_token, decode_token
from app.models.custom_field import CustomFieldDefinition
from app.models.event import Event, EventStatus
from app.models.event_field_config import EventFieldConfig
from app.models.participant import Participant, RegistrationStatus
from app.models.participant_login_code import ParticipantLoginCode
from app.models.preference_request import ParticipantPreferenceRequest
from app.schemas.participant import (
    ParticipantPortalCodeRequest,
    ParticipantPortalCodeVerify,
    ParticipantPortalUpdate,
    ParticipantUpdate,
)
from app.services.field_conditions import format_errors, load_defs, person_of, reference_date
from app.services.allocation_service import unassign_all_for_participant
from app.services.participant_events import publish_participant_board_change
from app.services.participant_service import update_participant

logger = get_logger(__name__)
router = APIRouter(prefix="/api/participant-portal", tags=["participant portal"])

_bearer = HTTPBearer()
_code_request_limiter = SlidingWindowLimiter(window=15 * 60)
_code_verify_limiter = SlidingWindowLimiter(window=10 * 60)
_CODE_TTL = timedelta(minutes=10)
_MAX_CODE_ATTEMPTS = 5
_CODE_REQUEST_LIMIT = 3
_CODE_VERIFY_LIMIT = 10
_SUPPORTED_LANGUAGES = {"en", "de", "ko", "es", "pt-BR", "fr"}
_EDITABLE_FIELDS = {
    "gender",
    "date_of_birth",
    "phone",
    "address",
    "country",
    "church_organisation",
    "message",
    "group_code",
    "preferred_language",
}
_CODE_REQUEST_RESPONSE = {
    "detail": (
        "If an active registration exists for that address, a sign-in code request has been accepted. "
        "If no email arrives, check the address or contact the event organisers."
    )
}


def _normalise_email(email: str) -> str:
    return email.strip().lower()


def _code_hash(email: str, code: str) -> str:
    secret = get_settings().secret_key.encode("utf-8")
    return hmac.new(secret, f"{email}:{code}".encode("utf-8"), hashlib.sha256).hexdigest()


def _rate_limit(limiter: SlidingWindowLimiter, request: Request, email: str, limit: int) -> None:
    ip = client_ip(request)
    if not limiter.hit(f"ip:{ip}", limit) or not limiter.hit(f"email:{email}", limit):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={"key": "errors.participant_portal.rate_limited"},
            headers={"Retry-After": str(int(limiter.window))},
        )


async def get_participant_email(
    credentials: HTTPAuthorizationCredentials = Depends(_bearer),
) -> str:
    payload = decode_token(credentials.credentials)
    if (
        payload is None
        or payload.get("type") != "access"
        or payload.get("role") != "participant"
        or not isinstance(payload.get("sub"), str)
        or "@" not in payload["sub"]
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"key": "errors.auth.token_invalid_or_expired"},
            headers={"WWW-Authenticate": "Bearer"},
        )
    return _normalise_email(payload["sub"])


@router.post("/request-code")
async def request_code(
    request: Request,
    background_tasks: BackgroundTasks,
    data: ParticipantPortalCodeRequest,
    db: AsyncSession = Depends(get_db),
):
    """Send an OTP when the email has at least one non-deleted registration."""
    email = _normalise_email(str(data.email))
    _rate_limit(_code_request_limiter, request, email, _CODE_REQUEST_LIMIT)

    participant = await db.scalar(
        select(Participant)
        .where(
            func.lower(func.trim(Participant.email)) == email,
            Participant.deleted_at.is_(None),
        )
        .order_by(Participant.created_at.desc())
        .limit(1)
    )
    if participant is None:
        return _CODE_REQUEST_RESPONSE

    code = f"{secrets.randbelow(1_000_000):06d}"
    challenge = await db.get(ParticipantLoginCode, email)
    if challenge is None:
        challenge = ParticipantLoginCode(email=email, code_hash=_code_hash(email, code))
    challenge.code_hash = _code_hash(email, code)
    challenge.expires_at = datetime.now(timezone.utc) + _CODE_TTL
    challenge.attempts = 0
    db.add(challenge)
    await db.flush()

    language = data.language if data.language in _SUPPORTED_LANGUAGES else "en"
    await db.commit()
    background_tasks.add_task(
        send_participant_login_code_email,
        email,
        code,
        language,
    )
    return _CODE_REQUEST_RESPONSE


@router.post("/verify-code")
async def verify_code(
    request: Request,
    data: ParticipantPortalCodeVerify,
    db: AsyncSession = Depends(get_db),
):
    email = _normalise_email(str(data.email))
    _rate_limit(_code_verify_limiter, request, email, _CODE_VERIFY_LIMIT)

    challenge = await db.get(ParticipantLoginCode, email)
    now = datetime.now(timezone.utc)
    valid = (
        challenge is not None
        and challenge.expires_at > now
        and challenge.attempts < _MAX_CODE_ATTEMPTS
        and hmac.compare_digest(challenge.code_hash, _code_hash(email, data.code))
    )
    if not valid:
        if challenge is not None:
            if challenge.expires_at <= now or challenge.attempts + 1 >= _MAX_CODE_ATTEMPTS:
                await db.delete(challenge)
            else:
                challenge.attempts += 1
                db.add(challenge)
            await db.flush()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"key": "errors.participant_portal.code_invalid"},
        )

    registered = await db.scalar(
        select(Participant.id)
        .where(
            func.lower(func.trim(Participant.email)) == email,
            Participant.deleted_at.is_(None),
        )
        .limit(1)
    )
    await db.delete(challenge)
    await db.flush()
    if registered is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"key": "errors.participant_portal.code_invalid"},
        )
    return {
        "access_token": create_access_token(email, "participant"),
        "token_type": "bearer",
    }


async def _registration_data(db: AsyncSession, email: str) -> list[dict]:
    result = await db.execute(
        select(Participant)
        .options(
            selectinload(Participant.event),
            selectinload(Participant.custom_field_values),
        )
        .where(
            func.lower(func.trim(Participant.email)) == email,
            Participant.deleted_at.is_(None),
        )
        .order_by(Participant.created_at.desc())
    )
    participants = list(result.scalars().all())
    if not participants:
        return []

    event_ids = {participant.event_id for participant in participants}
    definitions_result = await db.execute(
        select(CustomFieldDefinition)
        .where(CustomFieldDefinition.event_id.in_(event_ids))
        .order_by(CustomFieldDefinition.sort_order)
    )
    definitions_by_event: dict[uuid.UUID, list[CustomFieldDefinition]] = {}
    for definition in definitions_result.scalars().all():
        definitions_by_event.setdefault(definition.event_id, []).append(definition)

    config_result = await db.execute(
        select(EventFieldConfig).where(EventFieldConfig.event_id.in_(event_ids))
    )
    configs_by_event: dict[uuid.UUID, dict[str, bool]] = {}
    for config in config_result.scalars().all():
        configs_by_event.setdefault(config.event_id, {})[config.field_name] = config.is_enabled

    preference_result = await db.execute(
        select(ParticipantPreferenceRequest)
        .where(ParticipantPreferenceRequest.participant_id.in_([p.id for p in participants]))
        .order_by(ParticipantPreferenceRequest.created_at)
    )
    preferences_by_participant: dict[uuid.UUID, list[dict]] = {}
    for preference in preference_result.scalars().all():
        preferences_by_participant.setdefault(preference.participant_id, []).append({
            "preferred_participant_number": preference.preferred_participant_number,
            "preferred_name": preference.preferred_name,
            "preferred_details": preference.preferred_details,
            "resolved": preference.resolved,
        })

    records = []
    for participant in participants:
        event = participant.event
        values = {str(value.field_id): value.value for value in participant.custom_field_values}
        custom_fields = [
            {
                "id": str(definition.id),
                "label": definition.label,
                "field_type": definition.field_type,
                "options": definition.options,
                "is_required": definition.is_required,
                "show_if": definition.show_if,
                "value": values.get(str(definition.id)),
            }
            for definition in definitions_by_event.get(participant.event_id, [])
            if definition.show_in_form and definition.field_type != "info"
        ]
        records.append({
            "id": participant.id,
            "event": {
                "id": event.id,
                "name": event.name,
                "start_date": event.start_date,
                "location": event.location,
                "is_archived": event.is_archived,
                "registration_open": event.status == EventStatus.OPEN,
                "enable_group_preferences": bool(
                    (event.settings or {}).get("enable_group_preferences")
                ),
            },
            "participant": {
                "first_name": participant.first_name,
                "last_name": participant.last_name,
                "email": participant.email,
                "gender": participant.gender,
                "date_of_birth": participant.date_of_birth,
                "phone": participant.phone,
                "address": participant.address,
                "country": participant.country,
                "church_organisation": participant.church_organisation,
                "message": participant.message,
                "group_code": participant.group_code,
                "preferred_language": participant.preferred_language,
                "registration_status": participant.registration_status.value,
                "gdpr_consent": participant.gdpr_consent,
                "participant_number": participant.participant_number,
                "created_at": participant.created_at,
            },
            "field_configs": configs_by_event.get(participant.event_id, {}),
            "custom_fields": custom_fields,
            "preference_requests": preferences_by_participant.get(participant.id, []),
        })
    return records


@router.get("/registrations")
async def list_my_registrations(
    email: str = Depends(get_participant_email),
    db: AsyncSession = Depends(get_db),
):
    return await _registration_data(db, email)


@router.patch("/registrations/{participant_id}")
async def update_my_registration(
    participant_id: uuid.UUID,
    data: ParticipantPortalUpdate,
    email: str = Depends(get_participant_email),
    db: AsyncSession = Depends(get_db),
):
    participant = await db.scalar(
        select(Participant)
        .options(selectinload(Participant.custom_field_values))
        .where(
            Participant.id == participant_id,
            func.lower(func.trim(Participant.email)) == email,
            Participant.deleted_at.is_(None),
        )
    )
    if participant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"key": "errors.participant.not_found"},
        )
    event = await db.get(Event, participant.event_id)
    if event is None or event.is_archived:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"key": "errors.participant_portal.event_read_only"},
        )
    if event.status != EventStatus.OPEN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"key": "errors.participant_portal.registration_closed"},
        )

    changes = data.model_dump(exclude_unset=True)
    incoming_custom_fields = changes.pop("custom_fields", None)
    incoming_preferences = changes.pop("preference_requests", None)
    if incoming_preferences is not None and not (
        (event.settings or {}).get("enable_group_preferences")
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"key": "errors.participant_portal.preferences_disabled"},
        )
    if "group_code" in changes and changes["group_code"] is not None:
        changes["group_code"] = changes["group_code"].strip()
        if changes["group_code"] and len(changes["group_code"]) < 3:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={"key": "errors.participant.group_code_too_short"},
            )
        if not changes["group_code"]:
            changes["group_code"] = None
    if "preferred_language" in changes and changes["preferred_language"] not in _SUPPORTED_LANGUAGES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"key": "errors.participant_portal.language_invalid"},
        )
    if "gender" in changes and changes["gender"] not in {None, "male", "female"}:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"key": "errors.participant_portal.field_invalid"},
        )

    definitions = await load_defs(db, participant.event_id)
    if incoming_custom_fields is not None:
        eligible = {
            str(definition.id): definition
            for definition in definitions
            if definition.show_in_form and definition.field_type != "info"
        }
        unknown = set(incoming_custom_fields) - eligible.keys()
        if unknown:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={"key": "errors.participant_portal.field_invalid"},
            )
        for field_id, value in incoming_custom_fields.items():
            definition = eligible[field_id]
            if value is None or value == "":
                continue
            if len(value) > 10_000:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail={"key": "errors.participant_portal.field_invalid"},
                )
            if definition.field_type == "select" and value not in (
                (definition.options or {}).get("choices") or []
            ):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail={"key": "errors.participant_portal.field_invalid"},
                )
            if definition.field_type == "boolean" and value.lower() not in {"true", "false", "yes", "no"}:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail={"key": "errors.participant_portal.field_invalid"},
                )
            if definition.field_type == "date":
                try:
                    date.fromisoformat(value)
                except ValueError:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        detail={"key": "errors.participant_portal.field_invalid"},
                    ) from None
            if definition.field_type == "number":
                try:
                    numeric_value = Decimal(value)
                except InvalidOperation:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        detail={"key": "errors.participant_portal.field_invalid"},
                    ) from None
                if not numeric_value.is_finite():
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        detail={"key": "errors.participant_portal.field_invalid"},
                    )
        merged_answers = dict(participant.custom_fields)
        merged_answers.update({
            key: value for key, value in incoming_custom_fields.items()
            if value not in (None, "")
        })
        for key, value in incoming_custom_fields.items():
            if value in (None, ""):
                merged_answers.pop(key, None)
        missing_required = {
            f"cf_{definition.id}": "errors.field.required"
            for definition in eligible.values()
            if definition.is_required
            and definition.show_if is None
            and not merged_answers.get(str(definition.id))
        }
        if missing_required:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={
                    "key": "errors.validation.summary",
                    "params": {},
                    "fields": missing_required,
                },
            )
        errors = format_errors(
            definitions,
            merged_answers,
            changes.get("phone", participant.phone),
        )
        if errors:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={"key": "errors.validation.summary", "params": {}, "fields": errors},
            )
        changes["custom_fields"] = incoming_custom_fields

    if changes:
        participant = await update_participant(
            db, participant, ParticipantUpdate(**changes)
        )

    if incoming_preferences is not None:
        existing_result = await db.execute(
            select(ParticipantPreferenceRequest).where(
                ParticipantPreferenceRequest.participant_id == participant.id
            )
        )
        existing_preferences = list(existing_result.scalars().all())
        requested_preferences = [
            item for item in (preference.model_dump() for preference in incoming_preferences)
            if item["preferred_name"] or item["preferred_participant_number"]
        ]
        existing_values = [
            (item.preferred_participant_number, item.preferred_name, item.preferred_details)
            for item in existing_preferences
        ]
        requested_values = [
            (
                item["preferred_participant_number"],
                item["preferred_name"],
                item["preferred_details"],
            )
            for item in requested_preferences
        ]
        if existing_values != requested_values:
            for old_preference in existing_preferences:
                await db.delete(old_preference)
            for item in requested_preferences:
                db.add(ParticipantPreferenceRequest(
                    event_id=participant.event_id,
                    participant_id=participant.id,
                    preferred_participant_number=item["preferred_participant_number"],
                    preferred_name=item["preferred_name"],
                    preferred_details=item["preferred_details"],
                ))
            await db.flush()

    logger.info(
        "participant_portal_registration_updated",
        participant_id=str(participant.id),
    )
    return (await _registration_data(db, email))


@router.post("/registrations/{participant_id}/cancel")
async def cancel_my_registration(
    participant_id: uuid.UUID,
    email: str = Depends(get_participant_email),
    db: AsyncSession = Depends(get_db),
):
    participant = await db.scalar(
        select(Participant).where(
            Participant.id == participant_id,
            func.lower(func.trim(Participant.email)) == email,
            Participant.deleted_at.is_(None),
        )
    )
    if participant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"key": "errors.participant.not_found"},
        )
    event = await db.get(Event, participant.event_id)
    if event is None or event.is_archived:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"key": "errors.participant_portal.event_read_only"},
        )

    if participant.registration_status != RegistrationStatus.CANCELLED:
        participant = await update_participant(
            db,
            participant,
            ParticipantUpdate(
                registration_status=RegistrationStatus.CANCELLED.value
            ),
        )
        removed = await unassign_all_for_participant(
            db,
            participant_id=participant.id,
        )
        if removed:
            logger.info(
                "participant_portal_allocations_cleared_on_cancel",
                participant_id=str(participant.id),
                allocations_removed=removed,
            )
        await publish_participant_board_change(
            participant.event_id,
            "participant_changed",
            participant_id=str(participant.id),
        )
        logger.info(
            "participant_portal_registration_cancelled",
            participant_id=str(participant.id),
        )

    return await _registration_data(db, email)
