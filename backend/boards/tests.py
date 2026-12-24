from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.test import TestCase

from .models import Board


class BoardModelTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create(clerk_user_id="user_a")

    def test_new_board_starts_with_an_empty_scene(self):
        board = Board.objects.create(owner=self.user, title="Notes")
        board.refresh_from_db()
        self.assertEqual(board.scene, {})
        self.assertEqual(board.scene_version, 0)

    def test_only_one_board_can_be_the_sample(self):
        Board.objects.create(owner=self.user, title="One")
        Board.objects.create(owner=self.user, title="Two")
        Board.objects.create(owner=self.user, title="Sample", is_sample=True)
        with self.assertRaises(IntegrityError), transaction.atomic():
            Board.objects.create(owner=self.user, title="Second sample", is_sample=True)

    def test_deleting_a_user_deletes_their_boards(self):
        Board.objects.create(owner=self.user, title="Notes")
        self.user.delete()
        self.assertEqual(Board.objects.count(), 0)
