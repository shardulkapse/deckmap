import json
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from io import BytesIO
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import urllib3
from botocore.exceptions import EndpointConnectionError
from django.contrib.auth import get_user_model
from django.db import IntegrityError, connection, transaction
from django.test import TestCase, TransactionTestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from . import gemini, processing, storage
from .models import AiCall, Board, Card, CardLink, Document, Figure, Slide, WeakSpot
from .tests import client_for, wait_until_a_request_is_blocked
from .tests_map_output import SLIDES, card, figure, link, mismatch, no_evidence

READY = {"status": "ready", "error_code": ""}
ANSWER = {
    "cards": [card("c1"), card("c2", 2, title="Second"), card("c3", 3)],
    "links": [link("c1", "c2")],
    "figures": [figure("f1", "£4.2m"), figure("f2", "£4.5m", 3, "c3"), figure("f3", "£9m")],
    "weak_spots": [no_evidence("c2"), mismatch("f1", "f2")],
}


def gemini_response(answer=ANSWER, http_status=200, status="completed"):
    body = {
        "status": status,
        "steps": [
            {"type": "thought", "signature": "x"},
            {
                "type": "model_output",
                "content": [{"type": "text", "text": json.dumps(answer)}],
            },
        ],
    }
    return urllib3.HTTPResponse(json.dumps(body).encode(), status=http_status)


class ProcessingTestData:
    def setUp(self):
        self.enterContext(override_settings(AI_ALLOWED_USERS=["user_a", "user_b"]))
        self.user = get_user_model().objects.create(clerk_user_id="user_a")
        self.other_user = get_user_model().objects.create(clerk_user_id="user_b")
        self.document = self.make_document(self.user)
        # Stand in for Gemini and Neon, so no test uses the network or any quota.
        for target, name in (("gemini.urllib3.request", "gemini"), ("storage.client", "bucket")):
            patcher = patch(f"boards.{target}")
            setattr(self, name, patcher.start())
            self.addCleanup(patcher.stop)
        self.gemini.side_effect = lambda *args, **options: gemini_response()
        self.bucket.get_object.side_effect = lambda **options: {"Body": BytesIO(b"%PDF")}

    def make_document(self, user):
        board = Board.objects.create(owner=user, title="Notes")
        document = Document.objects.create(
            board=board, filename="a.pdf", storage_key="a", page_count=len(SLIDES)
        )
        Slide.objects.bulk_create(
            Slide(document=document, number=number, text=text)
            for number, text in SLIDES.items()
        )
        return document

    def process(self, document=None, user=None):
        document = document or self.document
        return client_for(user or self.user).post(f"/api/boards/{document.board_id}/process")

    def use_calls(self, user, count, kind="map", **age):
        for _ in range(count):
            call = AiCall.objects.create(user=user, kind=kind)
            AiCall.objects.filter(id=call.id).update(created_at=timezone.now() - timedelta(**age))

    def assert_no_map(self):
        for model in (Card, CardLink, Figure, WeakSpot):
            self.assertFalse(model.objects.exists())


class ProcessTests(ProcessingTestData, TestCase):
    def test_the_whole_map_is_saved(self):
        response = self.process()
        self.assertEqual((response.status_code, response.json()), (200, READY))

        self.document.refresh_from_db()
        self.assertEqual(self.document.attempt, 1)
        self.assertEqual(self.document.model, gemini.MODEL)
        cards = self.document.cards.order_by("order")
        self.assertEqual([(c.order, c.slide.number) for c in cards], [(0, 1), (1, 2), (2, 3)])
        saved_link = CardLink.objects.get()
        self.assertEqual((saved_link.from_card, saved_link.to_card), (cards[0], cards[1]))
        self.assertEqual(
            list(
                Figure.objects.order_by("value").values_list(
                    "value", "confirmed", "slide__number", "card__order"
                )
            ),
            [("£4.2m", True, 1, 0), ("£4.5m", True, 3, 2), ("£9m", False, 1, 0)],
        )
        claim = WeakSpot.objects.get(kind="no_evidence")
        self.assertEqual((claim.card, claim.figure_a), (cards[1], None))
        clash = WeakSpot.objects.get(kind="figure_mismatch")
        self.assertEqual((clash.figure_a.value, clash.figure_b.value), ("£4.2m", "£4.5m"))

    @override_settings(GEMINI_API_KEY="test-key")
    def test_what_gemini_is_sent(self):
        self.process()
        options = self.gemini.call_args.kwargs
        self.assertEqual(options["headers"], {"x-goog-api-key": "test-key"})
        self.assertIs(options["retries"], False)
        self.assertIs(options["json"]["store"], False)
        self.assertEqual(options["json"]["input"][0]["data"], "JVBERg==")
        # A docstring in the schema would reach the AI.
        self.assertNotIn("description", options["json"]["response_format"]["schema"])

    def test_a_claim_outlasts_the_gemini_timeout(self):
        self.assertGreater(processing.STALE_AFTER.total_seconds(), gemini.TIMEOUT_SECONDS)

    def test_a_ready_document_is_never_processed_again(self):
        self.process()
        self.use_calls(self.user, processing.DAILY_CALLS_PER_USER, hours=1)
        self.assertEqual(self.process().json(), READY)
        self.assertEqual(self.gemini.call_count, 1)
        self.assertEqual(Card.objects.count(), 3)

    def test_someone_else_cannot_process_a_board(self):
        self.assertEqual(self.process(user=self.other_user).status_code, 404)
        self.gemini.assert_not_called()

    def test_the_sample_cannot_be_processed(self):
        Board.objects.filter(id=self.document.board_id).update(is_sample=True)
        self.assertEqual(self.process().status_code, 403)
        self.gemini.assert_not_called()

    def test_a_board_without_a_pdf(self):
        board = Board.objects.create(owner=self.user, title="Empty")
        response = client_for(self.user).post(f"/api/boards/{board.id}/process")
        self.assertEqual(response.status_code, 404)

    def test_only_a_stale_claim_can_be_taken_over(self):
        for age, status, attempt in ((4, "processing", 1), (6, "ready", 2)):
            with self.subTest(minutes=age):
                Document.objects.update(
                    status="processing",
                    attempt=1,
                    started_at=timezone.now() - timedelta(minutes=age),
                )
                self.assertEqual(self.process().json()["status"], status)
                self.document.refresh_from_db()
                self.assertEqual(self.document.attempt, attempt)

    def test_failures_are_recorded_and_can_be_retried(self):
        two_cards = {"cards": [card("c1"), card("c2")]}
        timeout = urllib3.exceptions.ReadTimeoutError(None, gemini.URL, "slow")
        cases = [
            ("ai_timeout", timeout),
            ("ai_failed", urllib3.exceptions.ProtocolError("dropped")),
            ("ai_busy", gemini_response(http_status=429)),
            ("ai_busy", gemini_response(http_status=503)),
            ("ai_failed", gemini_response(http_status=400)),
            ("ai_failed", gemini_response(status="incomplete")),
            ("ai_failed", urllib3.HTTPResponse(b"not json", status=200)),
            ("ai_failed", urllib3.HTTPResponse(b"{}", status=200)),
            ("map_rejected", gemini_response(two_cards)),
        ]
        with patch.object(processing, "DAILY_CALLS_PER_USER", 100):
            for error_code, outcome in cases:
                with self.subTest(error_code), self.assertLogs("boards.processing", "ERROR"):
                    self.gemini.side_effect = [outcome]
                    response = self.process()
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(
                        response.json(), {"status": "failed", "error_code": error_code}
                    )
                    self.assert_no_map()
            # Every one of them reached Gemini, so every one counts.
            self.assertEqual(AiCall.objects.count(), len(cases))
            self.gemini.side_effect = [gemini_response()]
            self.assertEqual(self.process().json(), READY)

    def test_a_pdf_that_cannot_be_loaded_does_not_count(self):
        self.bucket.get_object.side_effect = EndpointConnectionError(endpoint_url="x")
        with self.assertLogs("boards.processing", "ERROR"):
            response = self.process()
        self.assertEqual(response.json()["error_code"], "pdf_unavailable")
        self.gemini.assert_not_called()
        self.assertEqual(AiCall.objects.count(), 0)

    def test_a_save_that_fails_halfway_leaves_nothing(self):
        client = client_for(self.user)
        client.raise_request_exception = False
        with (
            patch.object(WeakSpot.objects, "bulk_create", side_effect=IntegrityError),
            self.assertLogs("django.request", "ERROR"),
        ):
            response = client.post(f"/api/boards/{self.document.board_id}/process")
        self.assertEqual(response.status_code, 500)
        self.assert_no_map()
        self.document.refresh_from_db()
        self.assertEqual(self.document.status, "failed")
        self.assertEqual(self.document.error_code, "internal_error")
        self.assertEqual(self.document.model, "")

    def test_a_slow_attempt_cannot_overwrite_the_one_that_replaced_it(self):
        def slow(outcome):
            """Gemini answers only after a second attempt has finished."""

            def respond(*args, **options):
                Document.objects.update(started_at=timezone.now() - timedelta(minutes=6))
                self.gemini.side_effect = [gemini_response()]
                self.assertEqual(self.process().json(), READY)
                return outcome

            return respond

        late_map = {**ANSWER, "cards": [card(id, title="Late") for id in ("c1", "c2", "c3")]}
        for name, outcome in (
            ("late map", gemini_response(late_map)),
            ("late failure", gemini_response(http_status=500)),
        ):
            with self.subTest(name), self.assertLogs("boards.processing", "WARNING"):
                Card.objects.all().delete()
                Document.objects.update(status="pending", attempt=0)
                self.gemini.side_effect = slow(outcome)
                self.assertEqual(self.process().json(), READY)
                self.document.refresh_from_db()
                self.assertEqual(self.document.attempt, 2)
                self.assertEqual(Card.objects.count(), 3)
                self.assertFalse(Card.objects.filter(title="Late").exists())

    def test_a_board_deleted_during_the_call(self):
        def respond(*args, **options):
            Board.objects.all().delete()
            return gemini_response()

        self.gemini.side_effect = respond
        with self.assertLogs("boards.processing", "WARNING"):
            self.assertEqual(self.process().status_code, 404)
        self.assert_no_map()
        # Deleting the board doesn't give the call back.
        self.assertEqual(self.user.ai_calls.count(), 1)


class DocumentStatusTests(ProcessingTestData, TestCase):
    def status(self, client=None):
        client = client or client_for(self.user)
        return client.get(f"/api/boards/{self.document.board_id}/document")

    def test_it_follows_processing(self):
        self.assertEqual(self.status().json(), {"status": "pending", "error_code": ""})
        self.gemini.side_effect = [gemini_response(http_status=429)]
        with self.assertLogs("boards.processing", "ERROR"):
            self.process()
        self.assertEqual(self.status().json(), {"status": "failed", "error_code": "ai_busy"})
        self.gemini.side_effect = [gemini_response()]
        self.process()
        self.assertEqual(self.status().json(), READY)

    def test_an_abandoned_claim_is_shown_as_failed_without_changing_it(self):
        interrupted = {"status": "failed", "error_code": "interrupted"}
        for age, expected in ((4, {"status": "processing", "error_code": ""}), (6, interrupted)):
            with self.subTest(minutes=age):
                started_at = timezone.now() - timedelta(minutes=age)
                Document.objects.update(status="processing", started_at=started_at)
                self.assertEqual(self.status().json(), expected)
                self.document.refresh_from_db()
                self.assertEqual(self.document.status, "processing")

    def test_who_can_see_it(self):
        self.assertEqual(self.status(client_for(self.other_user)).status_code, 404)
        self.assertEqual(self.status(APIClient()).status_code, 401)
        Board.objects.filter(id=self.document.board_id).update(is_sample=True)
        for client in (APIClient(), client_for(self.other_user)):
            self.assertEqual(self.status(client).status_code, 200)

    def test_a_board_without_a_pdf(self):
        Document.objects.all().delete()
        self.assertEqual(self.status().status_code, 404)


class MapTests(ProcessingTestData, TestCase):
    def get_map(self, client=None):
        client = client or client_for(self.user)
        return client.get(f"/api/boards/{self.document.board_id}/map")

    def test_the_whole_map_is_returned(self):
        self.process()
        first, second, third = self.document.cards.order_by("order")
        a, b, unconfirmed = Figure.objects.order_by("id")
        saved_link = CardLink.objects.get()
        claim, clash = WeakSpot.objects.order_by("id")

        def card_json(card, slide, title, *figures):
            return {
                "id": card.id,
                "slide": slide,
                "title": title,
                "explanation": "Why",
                "figures": list(figures),
            }

        def figure_json(figure, slide, value, confirmed):
            return {
                "id": figure.id,
                "slide": slide,
                "label": "Revenue",
                "value": value,
                "confirmed": confirmed,
            }

        def spot_json(spot, kind, card=None, figure_a=None, figure_b=None):
            return {
                "id": spot.id,
                "kind": kind,
                "card": card,
                "figure_a": figure_a,
                "figure_b": figure_b,
                "explanation": "Why",
            }

        response = self.get_map()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                "cards": [
                    card_json(
                        first,
                        1,
                        "Title",
                        figure_json(a, 1, "£4.2m", True),
                        figure_json(unconfirmed, 1, "£9m", False),
                    ),
                    card_json(second, 2, "Second"),
                    card_json(third, 3, "Title", figure_json(b, 3, "£4.5m", True)),
                ],
                "links": [
                    {
                        "id": saved_link.id,
                        "from_card": first.id,
                        "to_card": second.id,
                        "label": "supports",
                    }
                ],
                "weak_spots": [
                    spot_json(claim, "no_evidence", card=second.id),
                    spot_json(clash, "figure_mismatch", figure_a=a.id, figure_b=b.id),
                ],
            },
        )

    def test_it_has_nothing_from_another_board(self):
        self.process(self.make_document(self.other_user), self.other_user)
        self.process()
        body = self.get_map().json()
        own_cards = set(self.document.cards.values_list("id", flat=True))
        self.assertEqual({c["id"] for c in body["cards"]}, own_cards)
        self.assertEqual(len(body["links"]), 1)
        self.assertEqual(len(body["weak_spots"]), 2)

    def test_more_cards_need_no_more_queries(self):
        self.process()
        slide = self.document.slides.first()
        for order in range(3, 10):
            extra = Card.objects.create(
                document=self.document, slide=slide, title="More", explanation="Why", order=order
            )
            Figure.objects.create(
                card=extra, slide=slide, label="Growth", value="12%", confirmed=True
            )
        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(len(self.get_map().json()["cards"]), 10)
        # The board, document, cards, figures, links and weak spots.
        self.assertEqual(len(queries), 6)
        for query in queries:
            self.assertNotIn('"slides"."text"', query["sql"])

    def test_a_map_that_is_not_ready(self):
        for status in ("pending", "processing", "failed"):
            with self.subTest(status):
                Document.objects.update(status=status)
                self.assertEqual(self.get_map().status_code, 409)

    def test_who_can_see_it(self):
        self.process()
        self.assertEqual(self.get_map(client_for(self.other_user)).status_code, 404)
        self.assertEqual(self.get_map(APIClient()).status_code, 401)
        Board.objects.filter(id=self.document.board_id).update(is_sample=True)
        for client in (APIClient(), client_for(self.other_user)):
            response = self.get_map(client)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(len(response.json()["cards"]), 3)

    def test_a_board_without_a_pdf(self):
        Document.objects.all().delete()
        self.assertEqual(self.get_map().status_code, 404)


class PdfUrlTests(ProcessingTestData, TestCase):
    def setUp(self):
        sign = storage.client.generate_presigned_url
        super().setUp()  # Replaces the client.
        # Signing happens on this machine, so this still doesn't use the network.
        self.bucket.generate_presigned_url.side_effect = sign

    def get_url(self, client=None):
        client = client or client_for(self.user)
        return client.get(f"/api/boards/{self.document.board_id}/pdf-url")

    def test_the_link_is_short_lived_and_for_this_pdf(self):
        Document.objects.update(storage_key="pdfs/mine.pdf")
        response = self.get_url()
        self.assertEqual(response.status_code, 200)
        url = urlsplit(response.json()["url"])
        self.assertTrue(url.path.endswith("/pdfs/mine.pdf"))
        query = parse_qs(url.query)
        self.assertEqual(query["X-Amz-Expires"], ["300"])
        # The only kind of signature Neon accepts.
        self.assertEqual(query["X-Amz-Algorithm"], ["AWS4-HMAC-SHA256"])

    def test_who_can_get_one(self):
        self.assertEqual(self.get_url(client_for(self.other_user)).status_code, 404)
        self.assertEqual(self.get_url(APIClient()).status_code, 401)
        self.bucket.generate_presigned_url.assert_not_called()
        Board.objects.filter(id=self.document.board_id).update(is_sample=True)
        for client in (APIClient(), client_for(self.other_user)):
            self.assertEqual(self.get_url(client).status_code, 200)

    def test_a_board_without_a_pdf(self):
        Document.objects.all().delete()
        self.assertEqual(self.get_url().status_code, 404)


class DailyLimitTests(ProcessingTestData, TestCase):
    def assert_refused(self, reason):
        response = self.process()
        self.assertEqual(response.status_code, 429)
        self.assertIn(reason, response.json()["detail"])
        self.gemini.assert_not_called()
        # The claim was undone, so it can be processed once the limit allows.
        self.document.refresh_from_db()
        self.assertEqual((self.document.status, self.document.attempt), ("pending", 0))

    def test_each_user_has_a_limit(self):
        self.use_calls(self.user, processing.DAILY_CALLS_PER_USER, hours=23)
        self.assert_refused("You've used")
        theirs = self.make_document(self.other_user)
        self.assertEqual(self.process(theirs, self.other_user).json(), READY)

    def test_everyone_shares_a_limit(self):
        self.use_calls(self.other_user, processing.DAILY_CALLS, hours=23)
        self.assert_refused("Deckmap has used")

    def test_the_last_allowed_call_and_calls_over_a_day_old(self):
        self.use_calls(self.user, processing.DAILY_CALLS, hours=25)
        self.use_calls(self.user, processing.DAILY_CALLS_PER_USER - 1, hours=1)
        self.assertEqual(self.process().json(), READY)


class SimultaneousProcessTests(ProcessingTestData, TransactionTestCase):
    """TestCase would hide its data from the second connection, and its own transaction
    would hide one of ours."""

    def process_during_a_claim(self, document):
        """Sends a request while another one has claimed self.document but not committed."""

        def second_request():
            try:
                return self.process(document)
            finally:
                connection.close()  # Each thread has its own.

        with ThreadPoolExecutor() as pool:
            with transaction.atomic():
                self.assertIsNotNone(processing.claim(self.document, self.user))
                future = pool.submit(second_request)
                wait_until_a_request_is_blocked(self)
            return future.result(timeout=30)

    def test_only_one_of_two_requests_claims_a_document(self):
        response = self.process_during_a_claim(self.document)
        self.assertEqual(response.json()["status"], "processing")
        self.gemini.assert_not_called()
        self.document.refresh_from_db()
        self.assertEqual(self.document.attempt, 1)
        self.assertEqual(AiCall.objects.count(), 1)

    def test_two_requests_cannot_share_the_last_call(self):
        self.use_calls(self.user, processing.DAILY_CALLS_PER_USER - 1, hours=1)
        response = self.process_during_a_claim(self.make_document(self.user))
        self.assertEqual(response.status_code, 429)
        self.gemini.assert_not_called()

    def test_no_transaction_is_open_during_slow_calls(self):
        def respond(*args, **options):
            self.assertFalse(connection.in_atomic_block)
            return gemini_response()

        def load(**options):
            self.assertFalse(connection.in_atomic_block)
            return {"Body": BytesIO(b"%PDF")}

        self.gemini.side_effect = respond
        self.bucket.get_object.side_effect = load
        self.assertEqual(self.process().json(), READY)
