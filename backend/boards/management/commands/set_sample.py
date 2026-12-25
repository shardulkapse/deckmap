import uuid

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from boards.models import Board, Document


class Command(BaseCommand):
    help = (
        "Makes a board the public, read-only sample. The current sample goes back to "
        "being an ordinary board. Close the board first, or its last notes may not save."
    )

    def add_arguments(self, parser):
        parser.add_argument("board_id", type=uuid.UUID)

    # Together, so a failure can't leave the site without a sample.
    @transaction.atomic
    def handle(self, board_id, **options):
        ready = Board.objects.filter(id=board_id, document__status=Document.Status.READY)
        if not ready.exists():
            raise CommandError("There is no such board, or its map isn't ready.")
        # In this order: Postgres never allows two samples, even for a moment.
        Board.objects.filter(is_sample=True).update(is_sample=False)
        Board.objects.filter(id=board_id).update(is_sample=True)
        self.stdout.write("Anyone can now open this board, its map and its PDF.")
