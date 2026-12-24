import uuid

from django.conf import settings
from django.db import models


class Board(models.Model):
    # A UUID because it appears in URLs. It is not what keeps a board private:
    # every request still checks the owner.
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="boards",
        # Django indexes foreign keys by default. The index below starts with
        # owner, so it already covers that and a second one would only slow writes.
        db_index=False,
    )
    title = models.CharField(max_length=200)

    # The Excalidraw canvas, stored as JSONB. Pass the function `dict`, not `{}`,
    # or every new board would share the same dictionary object.
    scene = models.JSONField(default=dict)
    # Goes up by one on each save, so a stale tab can't overwrite newer notes.
    scene_version = models.PositiveIntegerField(default=0)

    is_sample = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "boards"
        indexes = [
            # Serves "my boards, newest first" without a separate sort.
            models.Index(fields=["owner", "-updated_at"], name="boards_owner_updated_idx"),
        ]
        constraints = [
            # Unique only among rows where is_sample is true, so there can be
            # one sample board and any number of ordinary ones.
            models.UniqueConstraint(
                fields=["is_sample"],
                condition=models.Q(is_sample=True),
                name="boards_only_one_sample",
            ),
        ]

    def __str__(self):
        return self.title


class Document(models.Model):
    """The PDF a board was made from."""

    class Status(models.TextChoices):
        PENDING = "pending"
        PROCESSING = "processing"
        READY = "ready"
        FAILED = "failed"

    # One-to-one adds a unique constraint, so a board can't have two documents.
    board = models.OneToOneField(Board, on_delete=models.CASCADE, related_name="document")
    filename = models.CharField(max_length=255)
    storage_key = models.CharField(max_length=255)
    page_count = models.PositiveSmallIntegerField()

    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.PENDING
    )
    # Goes up by one each time processing starts, so a slow attempt can tell that
    # a newer one has replaced it.
    attempt = models.PositiveIntegerField(default=0)
    started_at = models.DateTimeField(null=True)
    error_code = models.CharField(max_length=50, blank=True)
    # The Gemini model that made the map.
    model = models.CharField(max_length=100, blank=True)

    class Meta:
        db_table = "documents"

    def __str__(self):
        return self.filename


class Slide(models.Model):
    """One page of the PDF, with the text that key figures are checked against."""

    document = models.ForeignKey(
        Document,
        on_delete=models.CASCADE,
        related_name="slides",
        db_index=False,  # The unique constraint's index starts with document.
    )
    number = models.PositiveSmallIntegerField()
    text = models.TextField(blank=True)

    class Meta:
        db_table = "slides"
        constraints = [
            models.UniqueConstraint(
                fields=["document", "number"], name="slides_unique_number"
            ),
        ]

    def __str__(self):
        return f"Slide {self.number}"

class Card(models.Model):
    """One main point of the document."""

    document = models.ForeignKey(Document, on_delete=models.CASCADE, related_name="cards")
    slide = models.ForeignKey(Slide, on_delete=models.CASCADE, related_name="cards")
    title = models.CharField(max_length=200)
    explanation = models.TextField()
    order = models.PositiveSmallIntegerField()

    class Meta:
        db_table = "cards"

    def __str__(self):
        return self.title


class CardLink(models.Model):
    """A labelled arrow. Reads as a sentence: from_card, label, to_card."""

    class Label(models.TextChoices):
        SUPPORTS = "supports"
        LEADS_TO = "leads to"
        PART_OF = "part of"
        EXAMPLE_OF = "example of"
        CONTRASTS_WITH = "contrasts with"
        DEPENDS_ON = "depends on"

    from_card = models.ForeignKey(
        Card,
        on_delete=models.CASCADE,
        related_name="links_out",
        db_index=False,  # The unique constraint's index starts with from_card.
    )
    to_card = models.ForeignKey(Card, on_delete=models.CASCADE, related_name="links_in")
    label = models.CharField(max_length=20, choices=Label.choices)

    class Meta:
        db_table = "card_links"
        constraints = [
            models.CheckConstraint(
                condition=~models.Q(from_card=models.F("to_card")),
                name="card_links_two_different_cards",
            ),
            models.UniqueConstraint(
                fields=["from_card", "to_card", "label"], name="card_links_unique"
            ),
        ]

    def __str__(self):
        return self.label


class Figure(models.Model):
    """A key figure on a card."""

    card = models.ForeignKey(Card, on_delete=models.CASCADE, related_name="figures")
    # The slide the figure is cited from, which can differ from the card's.
    slide = models.ForeignKey(Slide, on_delete=models.CASCADE, related_name="figures")
    label = models.CharField(max_length=200)
    # Text, because it is matched against the printed string, such as "£4.2m".
    value = models.CharField(max_length=100)
    # Whether the value was found in the slide's text. No default, so that code
    # saving a figure has to say.
    confirmed = models.BooleanField()

    class Meta:
        db_table = "figures"

    def __str__(self):
        return f"{self.label}: {self.value}"


class WeakSpot(models.Model):
    class Kind(models.TextChoices):
        NO_EVIDENCE = "no_evidence"
        FIGURE_MISMATCH = "figure_mismatch"

    document = models.ForeignKey(
        Document, on_delete=models.CASCADE, related_name="weak_spots"
    )
    kind = models.CharField(max_length=20, choices=Kind.choices)
    card = models.ForeignKey(
        Card, on_delete=models.CASCADE, null=True, related_name="weak_spots"
    )
    # "+" means no reverse lookup from a figure, which nothing needs.
    figure_a = models.ForeignKey(
        Figure, on_delete=models.CASCADE, null=True, related_name="+"
    )
    figure_b = models.ForeignKey(
        Figure, on_delete=models.CASCADE, null=True, related_name="+"
    )
    explanation = models.TextField()

    class Meta:
        db_table = "weak_spots"
        constraints = [
            models.CheckConstraint(
                condition=models.Q(kind="no_evidence", card__isnull=False)
                | models.Q(
                    kind="figure_mismatch",
                    figure_a__isnull=False,
                    figure_b__isnull=False,
                ),
                name="weak_spots_kind_has_its_subject",
            ),
            models.CheckConstraint(
                condition=~models.Q(figure_a=models.F("figure_b")),
                name="weak_spots_two_different_figures",
            ),
        ]

    def __str__(self):
        return self.kind


class AiCall(models.Model):
    """One request to Gemini, kept to enforce the daily limits."""

    class Kind(models.TextChoices):
        MAP = "map"
        DIAGRAM = "diagram"

    # The user, not the board, so deleting a board doesn't reset the limit.
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="ai_calls",
        db_index=False,  # The index below starts with user.
    )
    kind = models.CharField(max_length=20, choices=Kind.choices)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "ai_calls"
        indexes = [
            models.Index(fields=["user", "created_at"], name="ai_calls_user_created_idx"),
        ]

    def __str__(self):
        return self.kind
