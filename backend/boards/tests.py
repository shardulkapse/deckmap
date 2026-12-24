import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from io import StringIO

from django.contrib.auth import get_user_model
from django.core.management import CommandError, call_command
from django.db import IntegrityError, connection, transaction
from django.test import TestCase, TransactionTestCase, override_settings
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient

from .models import Board

OLD_SCENE = {"elements": [{"id": "old"}]}
NEW_SCENE = {"elements": [{"id": "new"}]}


def client_for(user):
    # Skips the token check, which has its own tests in users/tests.py.
    client = APIClient()
    client.force_authenticate(user)
    return client


def save_scene(client, board_id, version, scene=NEW_SCENE):
    body = {"scene": scene, "scene_version": version}
    return client.put(f"/api/boards/{board_id}/scene", body, format="json")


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


class BoardApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        User = get_user_model()
        cls.user = User.objects.create(clerk_user_id="user_a")
        cls.other_user = User.objects.create(clerk_user_id="user_b")
        cls.board = Board.objects.create(owner=cls.user, title="Mine", scene=OLD_SCENE)
        cls.others = Board.objects.create(
            owner=cls.other_user, title="Theirs", scene=OLD_SCENE
        )
        cls.sample = Board.objects.create(
            owner=cls.user, title="Sample", scene=OLD_SCENE, is_sample=True
        )

    def setUp(self):
        self.client = client_for(self.user)

    def requests(self, client, board_id):
        """Every valid request that names a board."""
        url = f"/api/boards/{board_id}"
        return {
            "open": lambda: client.get(url),
            "rename": lambda: client.patch(url, {"title": "Changed"}, format="json"),
            "save": lambda: save_scene(client, board_id, 0),
            "delete": lambda: client.delete(url),
        }

    def assert_unchanged(self, board):
        current = Board.objects.get(id=board.id)
        for field in ("title", "scene", "scene_version", "updated_at"):
            self.assertEqual(getattr(current, field), getattr(board, field))

    def test_someone_elses_board_looks_the_same_as_a_missing_one(self):
        theirs = self.requests(self.client, self.others.id)
        missing = self.requests(self.client, uuid.uuid4())
        for name in theirs:
            with self.subTest(name):
                response = theirs[name]()
                self.assertEqual(response.status_code, 404)
                self.assertEqual(response.json(), missing[name]().json())
        self.assert_unchanged(self.others)

    def test_every_request_needs_sign_in_whether_or_not_the_board_exists(self):
        anonymous = APIClient()
        self.assertEqual(anonymous.get("/api/boards").status_code, 401)
        for board_id in (self.board.id, uuid.uuid4()):
            for name, send in self.requests(anonymous, board_id).items():
                with self.subTest(name, board_id=board_id):
                    self.assertEqual(send().status_code, 401)
        self.assert_unchanged(self.board)

    def test_anyone_can_open_the_sample(self):
        for client in (APIClient(), self.client, client_for(self.other_user)):
            response = client.get(f"/api/boards/{self.sample.id}")
            self.assertEqual(response.status_code, 200)
            self.assertTrue(response.json()["is_sample"])

    def test_a_bad_token_is_rejected_even_for_the_sample(self):
        response = APIClient().get(
            f"/api/boards/{self.sample.id}", headers={"Authorization": "Bearer junk"}
        )
        self.assertEqual(response.status_code, 401)

    def test_nobody_can_change_the_sample(self):
        # self.user owns it.
        clients = ((APIClient(), 401), (self.client, 403), (client_for(self.other_user), 403))
        for client, expected in clients:
            for name, send in self.requests(client, self.sample.id).items():
                if name != "open":
                    with self.subTest(name, expected=expected):
                        self.assertEqual(send().status_code, expected)
        self.assert_unchanged(self.sample)

    def test_the_list_has_only_my_boards_newest_first_without_scenes(self):
        newer = Board.objects.create(owner=self.user, title="Newer")
        with CaptureQueriesContext(connection) as queries:
            response = self.client.get("/api/boards")
        self.assertEqual(
            [board["id"] for board in response.json()], [str(newer.id), str(self.board.id)]
        )
        self.assertNotIn("scene", response.json()[0])
        # One query: more would mean a skipped column is being fetched per board.
        self.assertEqual(len(queries), 1)
        self.assertNotIn('"scene"', queries[0]["sql"])

    def test_opening_a_board_returns_its_scene(self):
        body = self.client.get(f"/api/boards/{self.board.id}").json()
        self.assertEqual(body["scene"], OLD_SCENE)
        self.assertEqual(body["scene_version"], 0)
        self.assertFalse(body["is_sample"])

    def test_renaming_changes_only_the_title(self):
        body = {
            "title": "  Renamed  ",
            "owner": self.other_user.id,
            "is_sample": True,
            "scene": NEW_SCENE,
            "scene_version": 9,
        }
        response = self.client.patch(f"/api/boards/{self.board.id}", body, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["title"], "Renamed")
        board = Board.objects.get(id=self.board.id)
        self.assertEqual(board.title, "Renamed")
        self.assertEqual(board.owner, self.user)
        self.assertFalse(board.is_sample)
        self.assertEqual(board.scene, OLD_SCENE)
        self.assertEqual(board.scene_version, 0)
        self.assertGreater(board.updated_at, self.board.updated_at)

    def test_renaming_does_not_write_the_scene_columns(self):
        with CaptureQueriesContext(connection) as queries:
            self.requests(self.client, self.board.id)["rename"]()
        updates = [q["sql"] for q in queries if q["sql"].startswith("UPDATE")]
        self.assertEqual(len(updates), 1)
        self.assertNotIn("scene", updates[0])

    def test_a_bad_title_is_rejected(self):
        for body in ({}, {"title": "   "}, {"title": None}, {"title": "a" * 201}):
            with self.subTest(body=body):
                response = self.client.patch(
                    f"/api/boards/{self.board.id}", body, format="json"
                )
                self.assertEqual(response.status_code, 400)
        self.assert_unchanged(self.board)

    def test_deleting_a_board(self):
        response = self.client.delete(f"/api/boards/{self.board.id}")
        self.assertEqual(response.status_code, 204)
        self.assertFalse(Board.objects.filter(id=self.board.id).exists())
        self.assertEqual(Board.objects.count(), 2)

    def test_saving_raises_the_version(self):
        response = save_scene(self.client, self.board.id, 0)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"scene_version": 1})
        board = Board.objects.get(id=self.board.id)
        self.assertEqual(board.scene, NEW_SCENE)
        self.assertEqual(board.scene_version, 1)
        self.assertGreater(board.updated_at, self.board.updated_at)

    def test_a_stale_save_gets_409_and_keeps_the_newer_scene(self):
        save_scene(self.client, self.board.id, 0)
        response = save_scene(self.client, self.board.id, 0, scene=OLD_SCENE)
        self.assertEqual(response.status_code, 409)
        board = Board.objects.get(id=self.board.id)
        self.assertEqual(board.scene, NEW_SCENE)
        self.assertEqual(board.scene_version, 1)

    def test_a_bad_scene_or_version_is_rejected(self):
        cases = {
            "not an object": (0, []),
            "null": (0, None),
            "no elements": (0, {}),
            "elements not a list": (0, {"elements": {}}),
            "text Postgres can't store": (0, {"elements": [{"text": "\u0000"}]}),
            "no version": (None, NEW_SCENE),
            "negative version": (-1, NEW_SCENE),
        }
        for name, (version, scene) in cases.items():
            with self.subTest(name):
                response = save_scene(self.client, self.board.id, version, scene)
                self.assertEqual(response.status_code, 400)
        self.assert_unchanged(self.board)

    def test_a_version_too_big_for_the_column_is_a_conflict(self):
        response = save_scene(self.client, self.board.id, 10**12)
        self.assertEqual(response.status_code, 409)

    @override_settings(DATA_UPLOAD_MAX_MEMORY_SIZE=1000)
    def test_an_oversized_scene_is_rejected(self):
        scene = {"elements": [{"text": "a" * 1000}]}
        response = save_scene(self.client, self.board.id, 0, scene)
        self.assertEqual(response.status_code, 413)
        self.assert_unchanged(self.board)


class SimultaneousSaveTests(TransactionTestCase):
    """TestCase would hide its data from the second connection used here."""

    def test_a_save_that_waited_for_another_gets_409(self):
        user = get_user_model().objects.create(clerk_user_id="user_a")
        board = Board.objects.create(owner=user, title="Notes", scene=OLD_SCENE)

        def second_save():
            try:
                scene = {"elements": [{"id": "second"}]}
                return save_scene(client_for(user), board.id, 0, scene)
            finally:
                connection.close()  # Each thread has its own.

        with ThreadPoolExecutor() as pool:
            with transaction.atomic():
                first = save_scene(client_for(user), board.id, 0)
                future = pool.submit(second_save)
                self.wait_until_a_save_is_blocked()
            second = future.result(timeout=30)

        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 409)
        board.refresh_from_db()
        self.assertEqual(board.scene, NEW_SCENE)
        self.assertEqual(board.scene_version, 1)

    def wait_until_a_save_is_blocked(self):
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted"
                    " AND pg_backend_pid() = ANY(pg_blocking_pids(pid)))"
                )
                if cursor.fetchone()[0]:
                    return
            time.sleep(0.05)
        self.fail("The second save never waited for the first.")


class CreateTestBoardsTests(TestCase):
    def test_it_adds_boards_for_an_existing_user(self):
        user = get_user_model().objects.create(clerk_user_id="user_a")
        call_command("create_test_boards", "user_a", stdout=StringIO())
        self.assertEqual(user.boards.count(), 3)

    def test_it_does_not_create_an_unknown_user(self):
        with self.assertRaises(CommandError):
            call_command("create_test_boards", "typo")
        self.assertFalse(get_user_model().objects.exists())
