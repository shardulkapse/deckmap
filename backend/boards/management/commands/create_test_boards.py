from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError

from boards.models import Board


class Command(BaseCommand):
    help = "Adds three empty boards for a user. For use until boards come from PDFs."

    def add_arguments(self, parser):
        parser.add_argument("clerk_user_id")

    def handle(self, clerk_user_id, **options):
        # Doesn't create the user: a typo would make one nobody can sign in as.
        user = get_user_model().objects.filter(clerk_user_id=clerk_user_id).first()
        if user is None:
            raise CommandError("No such user. Sign in to the app once first.")
        for number in range(1, 4):
            board = Board.objects.create(owner=user, title=f"Test board {number}")
            self.stdout.write(f"{board.id}  {board.title}")
