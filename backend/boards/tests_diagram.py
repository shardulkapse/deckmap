import json
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import urllib3
from django.db import connection, transaction
from django.test import SimpleTestCase, TestCase, TransactionTestCase

from . import gemini, processing
from .diagram_output import DiagramRejected, numbers_appear_in, validate_diagram
from .models import AiCall, Board
from .tests import client_for, wait_until_a_request_is_blocked
from .tests_processing import ProcessingTestData, gemini_response

NOTES = [
    {"id": "n1", "text": "Survey sent to 1,200 people"},
    {"id": "n2", "text": "62% replied"},
    {"id": "n3", "text": "Reminders work"},
]
ARROWS = [{"from_note": "n3", "to_note": "n2", "label": "adds 10 points"}]


def node(id, *notes, text="A point"):
    return {"id": id, "text": text, "notes": list(notes)}


def link(from_node, to_node, label="leads to"):
    return {"from_node": from_node, "to_node": to_node, "label": label}


ANSWER = {
    "nodes": [node("b1", "n1"), node("b2", "n2", text="62% replied"), node("b3", "n3")],
    "links": [link("b1", "b2"), link("b3", "b2", "")],
}


class ValidateDiagramTests(SimpleTestCase):
    def validate(self, nodes=ANSWER["nodes"], links=()):
        answer = json.dumps({"nodes": nodes, "links": list(links)})
        return validate_diagram(answer, NOTES, ARROWS).model_dump()

    def test_a_good_answer_is_kept_whole(self):
        self.assertEqual(self.validate(**ANSWER), ANSWER)

    def test_an_unusable_answer_is_rejected(self):
        one_box = json.dumps({"nodes": [node("b1", "n1"), node("b2", "n9")]})
        for answer in ("", "not json", "[]", "{}", '{"nodes": 1}', one_box):
            with self.subTest(answer), self.assertRaises(DiagramRejected):
                validate_diagram(answer, NOTES, ARROWS)

    def test_only_the_invalid_boxes_are_dropped(self):
        good = ANSWER["nodes"]
        for name, bad in {
            "no notes": node("b4"),
            "made-up note": node("b4", "n9"),
            "repeated ID": node("b1", "n2"),
            "empty text": node("b4", "n1", text=" "),
            "long text": node("b4", "n1", text="x" * 201),
            "null character": node("b4", "n1", text="a\0b"),
            "not an object": "b4",
        }.items():
            with self.subTest(name):
                self.assertEqual(self.validate([*good, bad])["nodes"], good)

    def test_a_box_with_an_invented_number_gets_the_notes_own_words(self):
        texts = {note["id"]: note["text"] for note in NOTES}
        for name, text in {"invented": "3 causes", "from another note": "62% replied"}.items():
            with self.subTest(name):
                answer = self.validate(
                    [node("b1", "n1", "n3", text=text), node("b2", "n2")], [link("b1", "b2")]
                )
                own_words = f"{texts['n1']}\n{texts['n3']}"
                self.assertEqual(answer["nodes"][0]["text"], own_words)
                self.assertEqual(len(answer["links"]), 1)

    def test_only_real_notes_are_listed_and_only_once(self):
        nodes = self.validate([node("b1", "n9", "n2", "n2", "n1"), node("b2", "n3")])["nodes"]
        self.assertEqual(nodes[0]["notes"], ["n2", "n1"])

    def test_only_the_invalid_links_are_dropped(self):
        good = link("b1", "b2")
        for name, bad in {
            "to itself": link("b1", "b1"),
            "to a missing box": link("b1", "b9"),
            "repeated": link("b1", "b2", "again"),
            "long label": link("b2", "b3", "x" * 41),
            "no label": {"from_node": "b2", "to_node": "b3"},
        }.items():
            with self.subTest(name):
                self.assertEqual(self.validate(links=[good, bad])["links"], [good])

    def test_a_label_with_an_invented_number_is_emptied(self):
        links = [link("b3", "b2", "adds 10 points"), link("b1", "b2", "after 5 days")]
        labels = [saved["label"] for saved in self.validate(links=links)["links"]]
        self.assertEqual(labels, ["adds 10 points", ""])

    def test_numbers_must_be_copied_whole(self):
        for text, source, expected in (
            ("No numbers", "", True),
            ("62 percent (of 1,200)", "62% of 1,200", True),
            ("Between 10-15%", "10–15%", True),
            ("Fell by -£5m", "-£5m", True),
            ("40 m² in Q3", "Q3: 40 m²", True),
            ("10² units", "10² units", True),
            ("6 people", "62 people", False),
            ("5%", "-5%", False),
            ("-5%", "5%", False),
            ("1200", "1,200", False),
            ("62% and 63%", "62%", False),
        ):
            with self.subTest(text, source=source):
                self.assertIs(numbers_appear_in(text, source), expected)


class DiagramTestData(ProcessingTestData):
    def setUp(self):
        super().setUp()
        self.gemini.side_effect = lambda *args, **options: gemini_response(ANSWER)

    def make_diagram(self, notes=NOTES, arrows=ARROWS):
        return client_for(self.user).post(
            f"/api/boards/{self.document.board_id}/diagram",
            {"notes": notes, "arrows": arrows},
            format="json",
        )


class DiagramTests(DiagramTestData, TestCase):
    def test_a_diagram_is_returned_and_the_board_is_unchanged(self):
        before = Board.objects.values().get()
        response = self.make_diagram()
        self.assertEqual((response.status_code, response.json()), (200, ANSWER))
        self.assertEqual(Board.objects.values().get(), before)
        self.assertEqual(AiCall.objects.get().kind, "diagram")

    def test_what_gemini_is_sent(self):
        self.make_diagram()
        options = self.gemini.call_args.kwargs
        body = options["json"]
        self.assertEqual(
            json.loads(body["input"][1]["text"]), {"notes": NOTES, "arrows": ARROWS}
        )
        self.assertEqual(body["generation_config"], {"thinking_level": "low"})
        self.assertIs(body["store"], False)
        self.assertIs(options["retries"], False)
        # A docstring in the schema would reach the AI.
        self.assertNotIn("description", body["response_format"]["schema"])

    def test_a_board_without_a_pdf_can_have_diagrams(self):
        self.document.delete()
        self.assertEqual(self.make_diagram().status_code, 200)

    def test_a_bad_request_costs_nothing(self):
        def many(count):
            return [{"id": f"n{number}", "text": "A"} for number in range(count)]

        for name, notes, arrows in (
            ("one note", NOTES[:1], []),
            ("too many notes", many(31), []),
            ("long note", [*NOTES, {"id": "n4", "text": "x" * 1001}], []),
            ("empty note", [*NOTES, {"id": "n4", "text": " "}], []),
            ("repeated ID", [*NOTES, NOTES[0]], []),
            ("arrow to a missing note", NOTES[:2], ARROWS),
            ("too many arrows", NOTES, ARROWS * 61),
            ("not a list", "notes", []),
        ):
            with self.subTest(name):
                self.assertEqual(self.make_diagram(notes, arrows).status_code, 400)
        self.gemini.assert_not_called()
        self.assertFalse(AiCall.objects.exists())
        self.assertEqual(self.make_diagram(many(30), []).status_code, 200)

    def test_failures_say_what_happened_and_count(self):
        timeout = urllib3.exceptions.ReadTimeoutError(None, gemini.URL, "slow")
        cases = [
            ("took too long", timeout),
            ("is busy", gemini_response(http_status=429)),
            ("couldn't be made", gemini_response(http_status=400)),
            ("couldn't be used", gemini_response({"nodes": []})),
        ]
        with patch.object(processing, "DAILY_DIAGRAMS_PER_USER", 100):
            for message, outcome in cases:
                with self.subTest(message), self.assertLogs("boards.views", "ERROR"):
                    self.gemini.side_effect = [outcome]
                    response = self.make_diagram()
                    self.assertEqual(response.status_code, 503)
                    self.assertIn(message, response.json()["detail"])
        self.assertEqual(AiCall.objects.count(), len(cases))


class DiagramLimitTests(DiagramTestData, TestCase):
    def assert_refused(self, reason):
        response = self.make_diagram()
        self.assertEqual(response.status_code, 429)
        self.assertIn(reason, response.json()["detail"])
        self.gemini.assert_not_called()

    def test_a_users_diagrams_leave_calls_for_maps(self):
        self.use_calls(self.user, processing.DAILY_DIAGRAMS_PER_USER, kind="diagram", hours=23)
        self.assert_refused("You've used today's diagrams")
        self.gemini.side_effect = lambda *args, **options: gemini_response()
        self.assertEqual(self.process().json()["status"], "ready")

    def test_everyones_diagrams_leave_calls_for_maps(self):
        self.use_calls(self.other_user, processing.DAILY_DIAGRAMS, kind="diagram", hours=23)
        self.assert_refused("Deckmap has used today's diagrams")
        self.gemini.side_effect = lambda *args, **options: gemini_response()
        self.assertEqual(self.process().json()["status"], "ready")

    def test_maps_count_towards_the_shared_limits(self):
        self.use_calls(self.user, processing.DAILY_CALLS_PER_USER, hours=23)
        self.assert_refused("You've used today's AI requests")

    def test_the_last_allowed_diagram_and_old_ones(self):
        self.use_calls(self.user, processing.DAILY_DIAGRAMS, kind="diagram", hours=25)
        self.use_calls(
            self.user, processing.DAILY_DIAGRAMS_PER_USER - 1, kind="diagram", hours=1
        )
        self.assertEqual(self.make_diagram().status_code, 200)


class SimultaneousDiagramTests(DiagramTestData, TransactionTestCase):
    def test_two_requests_cannot_share_the_last_call(self):
        self.use_calls(
            self.user, processing.DAILY_DIAGRAMS_PER_USER - 1, kind="diagram", hours=1
        )

        def second_request():
            try:
                return self.make_diagram()
            finally:
                connection.close()  # Each thread has its own.

        with ThreadPoolExecutor() as pool:
            with transaction.atomic():
                processing.reserve_call(self.user, AiCall.Kind.DIAGRAM)
                future = pool.submit(second_request)
                wait_until_a_request_is_blocked(self)
            self.assertEqual(future.result(timeout=30).status_code, 429)
        self.gemini.assert_not_called()

    def test_no_transaction_is_open_during_the_call(self):
        def respond(*args, **options):
            self.assertFalse(connection.in_atomic_block)
            return gemini_response(ANSWER)

        self.gemini.side_effect = respond
        self.assertEqual(self.make_diagram().status_code, 200)
