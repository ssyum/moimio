"""Notifications for participant changes that affect live allocation boards."""

from app.core.logging import get_logger

logger = get_logger(__name__)


async def publish_participant_board_change(event_id, kind: str, **extra) -> None:
    """Notify open allocation boards to refresh their participant roster."""
    try:
        from app.core.pubsub import broker
        await broker.publish(
            f"organise:{event_id}",
            {
                "type": "allocation_changed",
                "kind": kind,
                "event_id": str(event_id),
                **extra,
            },
        )
    except Exception as error:
        logger.warning(
            "organise_pubsub_publish_failed",
            error=str(error),
            kind=kind,
        )
