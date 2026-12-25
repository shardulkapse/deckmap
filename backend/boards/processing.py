"""Turns an uploaded document into a map, and notes into a diagram.

Making a map is safe to retry at any point. A diagram isn't saved here at all."""

import logging
from datetime import timedelta

from django.db import connection, transaction
from django.db.models import F, Q
from django.utils import timezone

from . import gemini, storage
from .diagram_output import validate_diagram
from .map_output import MapRejected, validate_map
from .models import AiCall, Card, CardLink, Document, Figure, WeakSpot

logger = logging.getLogger(__name__)

DAILY_CALLS_PER_USER = 5
# Google's free quota is shared by the whole project, and it doesn't publish the number.
# Keep this under the "requests per day" shown for the model in AI Studio.
DAILY_CALLS = 15
# Part of the limits above, not on top of them, so diagrams always leave some for maps.
DAILY_DIAGRAMS_PER_USER = 3
DAILY_DIAGRAMS = 10
# Longer than a healthy attempt takes: the download, gemini.TIMEOUT_SECONDS and the save.
STALE_AFTER = timedelta(minutes=5)
# Any number works, as long as nothing else in this database locks the same one.
AI_CALLS_LOCK = 1


class LimitReached(Exception):
    pass


def process(document, user):
    """Makes the map, unless it is already made or being made.

    The outcome is saved on the document. Raises LimitReached if no call is allowed.
    """
    claimed = claim(document, user)
    if claimed is None:
        return
    attempt, call = claimed
    try:
        try:
            pdf = storage.load_pdf(document.storage_key)
        except storage.StorageError:
            call.delete()  # Gemini was never asked.
            raise
        answer = gemini.request_map(pdf)
        slides = dict(document.slides.values_list("number", "text"))
        save_map(document, attempt, validate_map(answer, slides))
    except storage.StorageError:
        logger.exception("Couldn't load the PDF of document %s", document.id)
        fail(document, attempt, "pdf_unavailable")
    except gemini.GeminiError as error:
        logger.exception("Gemini failed for document %s", document.id)
        fail(document, attempt, error.code)
    except MapRejected:
        logger.exception("The map for document %s was rejected", document.id)
        fail(document, attempt, "map_rejected")
    except Exception:
        fail(document, attempt, "internal_error")
        raise


def make_diagram(user, notes, arrows):
    """Returns the checked diagram. Raises LimitReached, GeminiError or DiagramRejected."""
    reserve_call(user, AiCall.Kind.DIAGRAM)  # Committed before the slow call starts.
    return validate_diagram(gemini.request_diagram(notes, arrows), notes, arrows)


def current_state(document):
    """The status and error code to show. Reports a claim that was abandoned, such as by a
    restart, as failed. The row is left alone: the next claim will take it over."""
    if (
        document.status == Document.Status.PROCESSING
        and document.started_at < timezone.now() - STALE_AFTER
    ):
        return {"status": Document.Status.FAILED, "error_code": "interrupted"}
    return {"status": document.status, "error_code": document.error_code}


@transaction.atomic
def claim(document, user):
    """Reserves the document and one AI call. Returns the attempt number and the call,
    or None if there is nothing to do."""
    now = timezone.now()
    # The check and the write are one statement, so only one request can claim it.
    claimed = Document.objects.filter(
        Q(status__in=[Document.Status.PENDING, Document.Status.FAILED])
        | Q(status=Document.Status.PROCESSING, started_at__lt=now - STALE_AFTER),
        id=document.id,
    ).update(
        status=Document.Status.PROCESSING,
        started_at=now,
        attempt=F("attempt") + 1,
        error_code="",
    )
    if not claimed:
        return None

    call = reserve_call(user, AiCall.Kind.MAP)  # Raising undoes the claim.

    # Still our number: nobody else can change the row until this transaction ends.
    attempt = Document.objects.values_list("attempt", flat=True).get(id=document.id)
    return attempt, call


@transaction.atomic
def reserve_call(user, kind):
    """Counts one AI call against the daily limits, or raises LimitReached."""
    # Held until the transaction ends. Without it, two requests could both count 4 calls
    # and both make a 5th.
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s)", [AI_CALLS_LOCK])

    # The last 24 hours rather than a calendar day: if no such window goes over, neither
    # can Google's day, which starts at midnight Pacific.
    recent = AiCall.objects.filter(created_at__gt=timezone.now() - timedelta(days=1))
    if recent.filter(user=user).count() >= DAILY_CALLS_PER_USER:
        raise LimitReached("You've used today's AI requests. Try again tomorrow.")
    if recent.count() >= DAILY_CALLS:
        raise LimitReached("Deckmap has used today's AI requests. Try again tomorrow.")
    if kind == AiCall.Kind.DIAGRAM:
        diagrams = recent.filter(kind=kind)
        if diagrams.filter(user=user).count() >= DAILY_DIAGRAMS_PER_USER:
            raise LimitReached("You've used today's diagrams. Try again tomorrow.")
        if diagrams.count() >= DAILY_DIAGRAMS:
            raise LimitReached("Deckmap has used today's diagrams. Try again tomorrow.")
    return AiCall.objects.create(user=user, kind=kind)


@transaction.atomic
def save_map(document, attempt, result):
    # First, because it also locks the row: a retry can't claim the document while its
    # map is being saved. If the rows below fail, this is undone with them.
    if not finish(document, attempt, status=Document.Status.READY, model=gemini.MODEL):
        return

    slide_ids = dict(document.slides.values_list("number", "id"))
    # The AI's own IDs, mapped to the rows made for them.
    cards = dict(
        zip(
            [card.id for card in result.cards],
            Card.objects.bulk_create(
                Card(
                    document=document,
                    slide_id=slide_ids[card.slide],
                    title=card.title,
                    explanation=card.explanation,
                    order=order,
                )
                for order, card in enumerate(result.cards)
            ),
        )
    )
    CardLink.objects.bulk_create(
        CardLink(
            from_card=cards[link.from_card], to_card=cards[link.to_card], label=link.label
        )
        for link in result.links
    )
    figures = dict(
        zip(
            [figure.id for figure in result.figures],
            Figure.objects.bulk_create(
                Figure(
                    card=cards[figure.card],
                    slide_id=slide_ids[figure.slide],
                    label=figure.label,
                    value=figure.value,
                    confirmed=figure.confirmed,
                )
                for figure in result.figures
            ),
        )
    )
    WeakSpot.objects.bulk_create(
        WeakSpot(
            document=document,
            kind=spot.kind,
            # get() because each kind leaves the other's fields empty.
            card=cards.get(spot.card),
            figure_a=figures.get(spot.figure_a),
            figure_b=figures.get(spot.figure_b),
            explanation=spot.explanation,
        )
        for spot in result.weak_spots
    )


def fail(document, attempt, error_code):
    finish(document, attempt, status=Document.Status.FAILED, error_code=error_code)


def finish(document, attempt, **changes):
    """Ends an attempt. Does nothing and returns False if a newer one has replaced it."""
    updated = Document.objects.filter(id=document.id, attempt=attempt).update(**changes)
    if not updated:
        logger.warning("Attempt %s on document %s was replaced", attempt, document.id)
    return bool(updated)
