import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO, StringIO
from unittest.mock import patch

from botocore.exceptions import EndpointConnectionError
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import CommandError, call_command
from django.db import IntegrityError, connection, transaction
from django.test import TestCase, TransactionTestCase, override_settings
from django.test.utils import CaptureQueriesContext
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
from rest_framework.test import APIClient

from . import pdf
from .models import Board, Card, CardLink, Document, Figure, Slide, WeakSpot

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


def wait_until_a_request_is_blocked(test):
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
    test.fail("The second request never waited for the first.")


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


@override_settings(AI_ALLOWED_USERS=["user_a", "user_b"])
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
            "document": lambda: client.get(f"{url}/document"),
            "map": lambda: client.get(f"{url}/map"),
            "pdf-url": lambda: client.get(f"{url}/pdf-url"),
            "process": lambda: client.post(f"{url}/process"),
            "diagram": lambda: client.post(f"{url}/diagram", {}, format="json"),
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

    def test_anyone_can_find_the_sample(self):
        for client in (APIClient(), client_for(self.other_user)):
            response = client.get("/api/sample")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json(), {"id": str(self.sample.id)})
        self.sample.delete()
        self.assertEqual(APIClient().get("/api/sample").status_code, 404)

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
                if name not in ("open", "document", "map", "pdf-url"):
                    with self.subTest(name, expected=expected):
                        self.assertEqual(send().status_code, expected)
        self.assert_unchanged(self.sample)

    def test_the_list_has_only_my_boards_newest_first_without_scenes(self):
        newer = Board.objects.create(owner=self.user, title="Newer")
        with CaptureQueriesContext(connection) as queries:
            response = self.client.get("/api/boards")
        boards = response.json()["boards"]
        self.assertEqual(
            [board["id"] for board in boards], [str(newer.id), str(self.board.id)]
        )
        self.assertNotIn("scene", boards[0])
        # One query: more would mean a skipped column is being fetched per board.
        self.assertEqual(len(queries), 1)
        self.assertNotIn('"scene"', queries[0]["sql"])

    def test_the_list_says_whether_i_can_create_boards(self):
        for allowed in (True, False):
            users = ["user_a"] if allowed else ["user_b"]
            with self.subTest(allowed=allowed), override_settings(AI_ALLOWED_USERS=users):
                self.assertIs(self.client.get("/api/boards").json()["can_create"], allowed)

    @override_settings(AI_ALLOWED_USERS=[])
    def test_an_account_that_is_not_approved_keeps_its_boards_but_not_the_ai(self):
        send = self.requests(self.client, self.board.id)
        for name in ("process", "diagram"):
            with self.subTest(name):
                response = send[name]()
                self.assertEqual(response.status_code, 403)
                self.assertIn("approved accounts", response.json()["detail"])
        for name in ("open", "rename", "save"):
            with self.subTest(name):
                self.assertEqual(send[name]().status_code, 200)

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

    def test_a_note_keeps_the_link_to_its_slide(self):
        note = {"link": "Slide 7", "customData": {"card": 12, "slide": 7}}
        save_scene(self.client, self.board.id, 0, {"elements": [note]})
        response = self.client.get(f"/api/boards/{self.board.id}")
        self.assertEqual(response.json()["scene"]["elements"], [note])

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
                wait_until_a_request_is_blocked(self)
            second = future.result(timeout=30)

        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 409)
        board.refresh_from_db()
        self.assertEqual(board.scene, NEW_SCENE)
        self.assertEqual(board.scene_version, 1)


class SetSampleTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create(clerk_user_id="user_a")

    def make_board(self, status):
        board = Board.objects.create(owner=self.user, title="Notes")
        Document.objects.create(
            board=board, filename="a.pdf", storage_key="a", page_count=1, status=status
        )
        return board

    def set_sample(self, board_id):
        call_command("set_sample", board_id, stdout=StringIO())

    def assert_sample(self, board):
        self.assertEqual(Board.objects.get(is_sample=True), board)

    def test_it_replaces_the_current_sample(self):
        first, second = self.make_board("ready"), self.make_board("ready")
        for board in (first, second, second):
            self.set_sample(board.id)
            self.assert_sample(board)

    def test_a_board_that_cannot_be_shown_leaves_the_sample_alone(self):
        sample = self.make_board("ready")
        self.set_sample(sample.id)
        without_pdf = Board.objects.create(owner=self.user, title="Empty")
        for board_id in (self.make_board("failed").id, without_pdf.id, uuid.uuid4()):
            with self.assertRaises(CommandError):
                self.set_sample(board_id)
        self.assert_sample(sample)


def make_pdf(*pages, password=None):
    """A PDF with one page for each string. An empty string makes a blank page."""
    writer = PdfWriter()
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    for text in pages:
        page = writer.add_blank_page(width=400, height=300)
        if text:
            page[NameObject("/Resources")] = DictionaryObject(
                {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
            )
            content = DecodedStreamObject()
            content.set_data(f"BT /F1 12 Tf 20 200 Td ({text}) Tj ET".encode())
            page[NameObject("/Contents")] = writer._add_object(content)
    if password:
        writer.encrypt(password)
    file = BytesIO()
    writer.write(file)
    return file.getvalue()


@override_settings(AI_ALLOWED_USERS=["user_a"])
class UploadTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = get_user_model().objects.create(clerk_user_id="user_a")
        cls.other_user = get_user_model().objects.create(clerk_user_id="user_b")

    def setUp(self):
        self.client = client_for(self.user)
        # Stands in for Neon, so no test uses the network.
        patcher = patch("boards.storage.client")
        self.bucket = patcher.start()
        self.addCleanup(patcher.stop)
        self.bucket.put_object.side_effect = self.keep_upload

    def keep_upload(self, *, Body, **options):
        self.stored = {**options, "Body": Body.read()}

    def upload(self, content=None, name="Q3 results.pdf", client=None):
        if content is None:
            content = make_pdf("Revenue rose 12%", "Costs fell")
        file = SimpleUploadedFile(name, content, content_type="application/pdf")
        return (client or self.client).post("/api/boards", {"file": file})

    def assert_nothing_created(self):
        self.assertEqual(Board.objects.count(), 0)
        self.bucket.put_object.assert_not_called()

    def test_an_upload_makes_a_board_a_document_and_slides(self):
        content = make_pdf("Revenue rose 12%", "Costs fell")
        response = self.upload(content)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["title"], "Q3 results")
        board = Board.objects.get(id=response.json()["id"])
        self.assertEqual(board.owner, self.user)
        self.assertEqual(board.document.filename, "Q3 results.pdf")
        self.assertEqual(board.document.page_count, 2)
        self.assertEqual(board.document.status, Document.Status.PENDING)
        self.assertEqual(
            list(board.document.slides.order_by("number").values_list("number", "text")),
            [(1, "Revenue rose 12%"), (2, "Costs fell")],
        )
        # The whole file, although reading its text moved to the end of it.
        self.assertEqual(self.stored["Body"], content)
        self.assertEqual(self.stored["Key"], board.document.storage_key)
        self.assertNotIn("results", board.document.storage_key)

    def test_unusable_files_are_rejected_with_a_reason(self):
        cases = {
            "not a PDF": (b"hello", "isn't a PDF"),
            "cut short": (make_pdf("Text")[:200], "damaged"),
            "empty": (b"", "damaged"),
            "password-protected": (make_pdf("Text", password="x"), "password-protected"),
            "no pages": (make_pdf(), "no pages"),
            "too many pages": (make_pdf(*["Text"] * 31), "31 pages"),
            "mostly without text": (make_pdf("Text", "", ""), "no text"),
        }
        for name, (content, reason) in cases.items():
            with self.subTest(name):
                response = self.upload(content)
                self.assertEqual(response.status_code, 400)
                self.assertIn(reason, response.json()["file"][0])
        self.assert_nothing_created()

    def test_the_longest_document_with_some_picture_slides_is_accepted(self):
        response = self.upload(make_pdf(*["Text", ""] * 15))
        self.assertEqual(response.status_code, 201)
        self.assertEqual(Slide.objects.count(), 30)

    def test_a_request_without_a_file_is_rejected(self):
        response = self.client.post("/api/boards", {"file": "text"})
        self.assertEqual(response.status_code, 400)
        self.assertIn("file", response.json())

    def test_a_file_over_the_limit_is_rejected(self):
        content = make_pdf("Text")
        # One byte over is caught after the body is read, and 20 KB over before.
        for over in (1, 20 * 1024):
            with self.subTest(over=over), patch.object(pdf, "MAX_BYTES", len(content)):
                response = self.upload(content + b" " * over)
                self.assertEqual(response.status_code, 413)
        self.assert_nothing_created()

    def test_a_file_bigger_than_the_json_limit_is_accepted(self):
        with override_settings(DATA_UPLOAD_MAX_MEMORY_SIZE=100):
            self.assertEqual(self.upload().status_code, 201)

    def test_uploading_needs_sign_in(self):
        self.assertEqual(self.upload(client=APIClient()).status_code, 401)
        self.assert_nothing_created()

    def test_uploading_needs_an_approved_account(self):
        # Reading the file would cost memory and time, so it must be refused first.
        with patch.object(pdf, "read_slides") as read_slides:
            response = self.upload(client=client_for(self.other_user))
        self.assertEqual(response.status_code, 403)
        read_slides.assert_not_called()
        self.assert_nothing_created()

    def test_text_postgres_cannot_store_is_removed(self):
        with patch("pypdf.PageObject.extract_text", return_value="a\0b\ud800c"):
            self.assertEqual(self.upload(make_pdf("Text")).status_code, 201)
        self.assertEqual(Slide.objects.get().text, "abc")

    def test_a_filename_without_a_usable_title(self):
        self.assertEqual(self.upload(name=" .pdf").json()["title"], "Untitled")
        long = self.upload(name="a" * 240 + ".pdf").json()["title"]
        self.assertEqual(long, "a" * 200)

    def test_nothing_is_created_if_storage_fails(self):
        self.bucket.put_object.side_effect = EndpointConnectionError(endpoint_url="x")
        with self.assertLogs("boards.views", "ERROR"):
            response = self.upload()
        self.assertEqual(response.status_code, 503)
        self.assertEqual(Board.objects.count(), 0)

    def test_the_file_is_removed_if_the_database_fails(self):
        self.client.raise_request_exception = False
        with (
            patch.object(Slide.objects, "bulk_create", side_effect=IntegrityError),
            self.assertLogs("django.request", "ERROR"),
        ):
            response = self.upload()
        self.assertEqual(response.status_code, 500)
        self.assertEqual(Board.objects.count(), 0)
        deleted = self.bucket.delete_object.call_args.kwargs["Key"]
        self.assertEqual(deleted, self.stored["Key"])

    def test_deleting_a_board_deletes_its_pdf(self):
        url = f"/api/boards/{self.upload().json()['id']}"
        self.assertEqual(client_for(self.other_user).delete(url).status_code, 404)
        self.bucket.delete_object.assert_not_called()

        self.assertEqual(self.client.delete(url).status_code, 204)
        self.assertEqual(Document.objects.count(), 0)
        self.assertEqual(Slide.objects.count(), 0)
        deleted = self.bucket.delete_object.call_args.kwargs["Key"]
        self.assertEqual(deleted, self.stored["Key"])

    def test_a_board_is_still_deleted_if_storage_fails(self):
        url = f"/api/boards/{self.upload().json()['id']}"
        self.bucket.delete_object.side_effect = EndpointConnectionError(endpoint_url="x")
        with self.assertLogs("boards.storage", "ERROR"):
            self.assertEqual(self.client.delete(url).status_code, 204)
        self.assertEqual(Board.objects.count(), 0)

class MapModelTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        user = get_user_model().objects.create(clerk_user_id="user_a")
        cls.board = Board.objects.create(owner=user, title="Notes")
        cls.document = Document.objects.create(
            board=cls.board, filename="a.pdf", storage_key="a", page_count=1
        )
        slide = Slide.objects.create(document=cls.document, number=1, text="12% and 15%")
        cls.a, cls.b = (
            Card.objects.create(
                document=cls.document, slide=slide, title=title, explanation="Why", order=order
            )
            for order, title in enumerate(["A", "B"])
        )
        cls.first, cls.second = (
            Figure.objects.create(
                card=cls.a, slide=slide, label="Growth", value=value, confirmed=True
            )
            for value in ("12%", "15%")
        )

    def assert_refused(self, constraint, model, **fields):
        with self.assertRaisesMessage(IntegrityError, constraint), transaction.atomic():
            model.objects.create(**fields)

    def add_spot(self, kind, **fields):
        return WeakSpot.objects.create(document=self.document, kind=kind, **fields)

    def test_a_link_joins_two_different_cards_once_per_label(self):
        CardLink.objects.create(from_card=self.a, to_card=self.b, label="supports")
        CardLink.objects.create(from_card=self.a, to_card=self.b, label="leads to")
        CardLink.objects.create(from_card=self.b, to_card=self.a, label="supports")
        self.assert_refused(
            "card_links_unique", CardLink, from_card=self.a, to_card=self.b, label="supports"
        )
        self.assert_refused(
            "card_links_two_different_cards",
            CardLink, from_card=self.a, to_card=self.a, label="supports",
        )

    def test_a_weak_spot_has_what_its_kind_needs(self):
        self.add_spot("no_evidence", card=self.a)
        self.add_spot("figure_mismatch", figure_a=self.first, figure_b=self.second)
        cases = [
            {"kind": "no_evidence"},
            {"kind": "figure_mismatch", "card": self.a},
            {"kind": "figure_mismatch", "figure_a": self.first},
            {"kind": "figure_mismatch", "figure_b": self.first},
            {"kind": "other", "card": self.a},
        ]
        for fields in cases:
            with self.subTest(fields=fields):
                self.assert_refused(
                    "weak_spots_kind_has_its_subject",
                    WeakSpot, document=self.document, **fields,
                )

    def test_a_mismatch_cannot_compare_a_figure_with_itself(self):
        self.assert_refused(
            "weak_spots_two_different_figures",
            WeakSpot,
            document=self.document,
            kind="figure_mismatch",
            figure_a=self.first,
            figure_b=self.first,
        )

    def test_deleting_a_board_deletes_its_map(self):
        CardLink.objects.create(from_card=self.a, to_card=self.b, label="supports")
        self.add_spot("no_evidence", card=self.a)
        self.add_spot("figure_mismatch", figure_a=self.first, figure_b=self.second)
        self.board.delete()
        for model in (Card, CardLink, Figure, WeakSpot):
            self.assertFalse(model.objects.exists())
