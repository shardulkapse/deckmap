import json

from django.test import SimpleTestCase

from .map_output import MapOutput, MapRejected, appears_in, comparable, validate_map
from .models import CardLink

SLIDES = {
    1: "Revenue rose 12% to £4.2m",
    2: "Costs fell",
    3: "Revenue reached £4.5m, or £4.2 M before tax",
}


def card(id, slide=1, **changes):
    return {"id": id, "slide": slide, "title": "Title", "explanation": "Why", **changes}


def link(from_card, to_card, label="supports"):
    return {"from_card": from_card, "to_card": to_card, "label": label}


def figure(id, value, slide=1, card="c1", **changes):
    return {
        "id": id, "card": card, "slide": slide, "label": "Revenue", "value": value, **changes
    }


def no_evidence(card, **changes):
    return {"kind": "no_evidence", "card": card, "explanation": "Why", **changes}


def mismatch(a, b, **changes):
    return {
        "kind": "figure_mismatch", "figure_a": a, "figure_b": b, "explanation": "Why", **changes
    }


def check(**changes):
    answer = {
        "cards": [card("c1"), card("c2", 2), card("c3", 3)],
        "links": [],
        "figures": [],
        "weak_spots": [],
        **changes,
    }
    return validate_map(json.dumps(answer), SLIDES)


class ValidateMapTests(SimpleTestCase):
    def test_a_good_answer_is_kept_whole(self):
        result = check(
            links=[link("c1", "c2")],
            figures=[figure("f1", "£4.2m"), figure("f2", "£4.5m", 3)],
            weak_spots=[no_evidence("c2"), mismatch("f1", "f2")],
        )
        self.assertEqual([c.id for c in result.cards], ["c1", "c2", "c3"])
        self.assertEqual(len(result.links), 1)
        self.assertEqual([f.confirmed for f in result.figures], [True, True])
        self.assertEqual(len(result.weak_spots), 2)

    def test_an_unusable_answer_is_rejected(self):
        two_cards = json.dumps({"cards": [card("c1"), card("c2")]})
        answers = ("", "{", '{"cards": [', "[]", "null", "{}", '{"cards": {}}', two_cards,
                   "[" * 200_000)
        for answer in answers:
            with self.subTest(answer[:30]), self.assertRaises(MapRejected):
                validate_map(answer, SLIDES)

    def test_invalid_cards_do_not_count_towards_the_minimum(self):
        with self.assertRaises(MapRejected):
            check(cards=[card("c1"), card("c2"), card("c3", slide=9)])

    def test_missing_lists_are_treated_as_empty(self):
        answer = {"cards": [card("c1"), card("c2"), card("c3")], "links": None}
        result = validate_map(json.dumps(answer), SLIDES)
        self.assertEqual((result.links, result.figures, result.weak_spots), ([], [], []))

    def test_only_the_invalid_cards_are_dropped(self):
        bad = {
            "not an object": "card",
            "no title": {"id": "x", "slide": 1, "explanation": "Why"},
            "blank title": card("x", title="  "),
            "title too long for the column": card("x", title="a" * 201),
            "text Postgres can't store": card("x", explanation="a\0b"),
            "half a character pair": card("x", explanation="\ud800"),
            "missing slide": card("x", slide=99),
            "slide isn't a number": card("x", slide="one"),
            "repeated ID": card("c1", title="Second"),
        }
        for name, item in bad.items():
            with self.subTest(name):
                result = check(cards=[card("c1"), item, card("c2"), card("c3")])
                self.assertEqual([c.id for c in result.cards], ["c1", "c2", "c3"])
                self.assertEqual(result.cards[0].title, "Title")

    def test_only_the_approved_labels_are_allowed(self):
        self.assertEqual(
            CardLink.Label.values,
            ["supports", "leads to", "part of", "example of", "contrasts with", "depends on"],
        )
        links = [link("c1", "c2", label) for label in [*CardLink.Label.values, "caused by"]]
        result = check(links=links)
        self.assertEqual([item.label for item in result.links], CardLink.Label.values)

    def test_only_the_invalid_links_are_dropped(self):
        good = link("c1", "c2")
        bad = [link("c1", "c1"), link("c1", "gone"), link("gone", "c1"), good, {}]
        result = check(links=[good, *bad, link("c2", "c1")])
        self.assertEqual(
            [(item.from_card, item.to_card) for item in result.links],
            [("c1", "c2"), ("c2", "c1")],
        )

    def test_a_figure_missing_from_its_slide_is_kept_but_not_confirmed(self):
        # The value is on slide 1, but slide 2 is cited.
        result = check(figures=[figure("f1", "£4.2m", 2), figure("f2", "£4.2m", 1)])
        self.assertEqual([f.confirmed for f in result.figures], [False, True])

    def test_the_ai_cannot_confirm_its_own_figure(self):
        result = check(figures=[figure("f1", "£9m", confirmed=True)])
        self.assertFalse(result.figures[0].confirmed)

    def test_an_open_bracket_in_a_label_is_closed(self):
        labels = {
            "Cost (per trip": "Cost (per trip)",
            "Cost (per trip)": "Cost (per trip)",
            "1) Cost": "1) Cost",
            "(" + "a" * 198: "(" + "a" * 198 + ")",
        }
        for label, closed in labels.items():
            with self.subTest(label[:20]):
                result = check(figures=[figure("f1", "12%", label=label)])
                self.assertEqual(result.figures[0].label, closed)
        # Closing it would make it too long for the column.
        self.assertEqual(check(figures=[figure("f1", "12%", label="(" + "a" * 199)]).figures, [])

    def test_only_the_invalid_figures_are_dropped(self):
        bad = [
            figure("x", "12%", slide=9),
            figure("x", "12%", card="gone"),
            figure("x", ""),
            figure("x", "1" * 101),
            figure("f1", "£9m"),
        ]
        result = check(figures=[figure("f1", "12%"), *bad])
        self.assertEqual([(f.id, f.value) for f in result.figures], [("f1", "12%")])

    def test_no_evidence_needs_a_card_that_was_kept(self):
        spots = [no_evidence("c1", figure_a="gone"), no_evidence("gone"), no_evidence(None)]
        result = check(weak_spots=[*spots, {"kind": "other", "explanation": "Why"}])
        self.assertEqual([spot.card for spot in result.weak_spots], ["c1"])
        self.assertIsNone(result.weak_spots[0].figure_a)

    def test_a_mismatch_needs_two_confirmed_unequal_figures_on_different_slides(self):
        figures = [
            figure("a", "£4.2m", 1),
            figure("b", "£4.5m", 3),
            figure("same slide", "12%", 1),
            figure("same value", "£4.2 M", 3),
            figure("unconfirmed", "£9m", 3),
        ]
        usable = check(figures=figures, weak_spots=[mismatch("a", "b", card="gone")])
        self.assertEqual(len(usable.weak_spots), 1)
        self.assertIsNone(usable.weak_spots[0].card)

        for other in ("a", "same slide", "same value", "unconfirmed", "gone", None):
            for pair in (("a", other), (other, "a")):
                with self.subTest(pair=pair):
                    result = check(figures=figures, weak_spots=[mismatch(*pair)])
                    self.assertEqual(result.weak_spots, [])

    def test_the_schema_for_the_ai_can_be_generated(self):
        schema = MapOutput.model_json_schema()
        self.assertEqual(
            set(schema["required"]), {"cards", "links", "figures", "weak_spots"}
        )
        self.assertNotIn("confirmed", json.dumps(schema))


class FigureMatchingTests(SimpleTestCase):
    def assert_matches(self, expected, cases):
        for value, text in cases:
            with self.subTest(value=value, text=text):
                self.assertIs(appears_in(value, text), expected)

    def test_case_spacing_and_unicode_variants_are_ignored(self):
        self.assert_matches(True, [
            ("£4.2m", "Revenue was £4.2M."),
            ("£4.2m", "£ 4.2 m"),
            ("£4.2 m", "£4.2m"),
            ("12%", "up 12 % on 2023"),
            ("12%", "up 12\u00a0%"),
            ("12%", "up 12\n%"),
            ("12%", "up １２％"),
            ("5 million users", "5 million\nusers"),
            ("USD 5", "costs usd5"),
            ("50 m²", "about 50m²"),
            ("1½", "1½ times"),
            ("12%", "12\u200b%"),
            ("20 °C", "20℃"),
        ])

    def test_a_number_must_match_whole(self):
        self.assert_matches(False, [
            ("12", "112"),
            ("12", "120"),
            ("12%", "112%"),
            ("4", "4.2"),
            ("2", "4.2"),
            ("5%", "0.5%"),
            ("5%", ".5%"),
            ("200", "1,200"),
            ("1", "1,200"),
            ("1,200", "11,200"),
            ("1,200", "1,200,000"),
            ("10", "10²"),
            ("1", "1½"),
            ("2", "½"),
            ("4.2m", "4.2 months"),
            ("USD 5", "AUSD 5"),
            ("4.2", "4 2"),
            ("12%", ""),
        ])

    def test_punctuation_and_words_around_a_number_do_not_matter(self):
        self.assert_matches(True, [
            ("12", "It rose 12."),
            ("12", "12, then 15"),
            ("12", "(12)"),
            ("2023", "in 2023 revenue"),
            ("24", "FY'24"),
            ("£4.2m", "£4.2m¹"),
            ("4.2m", "£4.2m"),
            ("200", "100 200 300"),
        ])

    def test_thousands_and_decimals(self):
        self.assert_matches(True, [
            ("1,200", "1,200 staff"),
            ("1,200.50", "$1,200.50"),
            ("1.200,50", "1.200,50 €"),
            ("1 234 567", "1 234 567"),
            ("1 234", "1\u202f234"),
            ("1\u00a0234", "1 234"),
            ("1'234", "1’234"),
        ])
        self.assert_matches(False, [
            ("1,200", "1200"),
            ("234", "1\u202f234"),
            ("1", "1\u00a0234"),
        ])

    def test_negative_numbers_and_ranges(self):
        self.assert_matches(True, [
            ("-5%", "fell −5%"),
            ("-5%", "fell –5%"),
            ("-£5m", "−£5m"),
            ("15%", "10-15%"),
            ("10-15%", "10–15%"),
            ("£15m", "£10m–£15m"),
            ("15%", "Costs\n- 15% growth"),
            ("(5%)", "(5%)"),
        ])
        self.assert_matches(False, [
            ("5%", "-5%"),
            ("5%", "fell −5%"),
            ("£5m", "-£5m"),
            ("5m", "-£5m"),
            ("-5%", "5%"),
            ("-15%", "10-15%"),
            ("-5%", "Costs\n- 5% growth"),
        ])

    def test_which_values_count_as_equal(self):
        for a, b in [("1,200", "1200"), ("£4.20", "£4.2"), ("12.0%", "12 %"), ("5M", "5m")]:
            with self.subTest(a=a, b=b):
                self.assertEqual(comparable(a), comparable(b))
        for a, b in [("12%", "-12%"), ("£5", "$5"), ("120", "12"), ("1.20", "120"), ("5%", "5")]:
            with self.subTest(a=a, b=b):
                self.assertNotEqual(comparable(a), comparable(b))
