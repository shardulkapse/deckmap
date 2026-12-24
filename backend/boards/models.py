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
