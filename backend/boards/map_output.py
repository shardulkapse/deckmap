"""The map as the AI returns it, and the checks it must pass before it is saved."""

import json
import re
import unicodedata
from dataclasses import dataclass
from typing import Annotated

from pydantic import AfterValidator, BaseModel, StringConstraints, ValidationError

from .models import CardLink, WeakSpot

MIN_CARDS = 3


class MapRejected(Exception):
    """The AI's answer can't be used at all."""


def reject_null_characters(text):
    if "\0" in text:
        raise ValueError("Postgres can't store null characters.")
    return text


def close_brackets(text):
    """Gemini sometimes leaves off the last bracket, as in "Cost per trip (excluding fares"."""
    return text + ")" * (text.count("(") - text.count(")"))


Text = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1),
    AfterValidator(reject_null_characters),
]
# The same limits as the columns in models.py.
ShortText = Annotated[Text, StringConstraints(max_length=200)]
Value = Annotated[Text, StringConstraints(max_length=100)]


# The IDs are the AI's own, such as "c1". They only connect items in one answer.
class CardOutput(BaseModel):
    id: Text
    slide: int
    title: ShortText
    explanation: Text


class LinkOutput(BaseModel):
    from_card: Text
    to_card: Text
    label: CardLink.Label


class FigureOutput(BaseModel):
    id: Text
    card: Text
    slide: int
    # The length is checked last, because closing a bracket makes the label longer.
    label: Annotated[Text, AfterValidator(close_brackets), StringConstraints(max_length=200)]
    value: Value


class WeakSpotOutput(BaseModel):
    kind: WeakSpot.Kind
    card: Text | None = None
    figure_a: Text | None = None
    figure_b: Text | None = None
    explanation: Text


# Describes the answer to the AI. validate_map checks items one at a time instead,
# because validating this would reject the whole map for one bad item. This isn't a
# docstring because Pydantic would send it to the AI as part of the schema.
class MapOutput(BaseModel):
    cards: list[CardOutput]
    links: list[LinkOutput]
    figures: list[FigureOutput]
    weak_spots: list[WeakSpotOutput]


class CheckedFigure(FigureOutput):
    confirmed: bool


@dataclass
class ValidMap:
    cards: list[CardOutput]
    links: list[LinkOutput]
    figures: list[CheckedFigure]
    weak_spots: list[WeakSpotOutput]


def validate_map(answer, slides):
    """Returns the usable parts of the AI's answer, or raises MapRejected.

    `answer` is JSON text and `slides` maps each slide number to its text.
    """
    try:
        data = json.loads(answer)
    except (ValueError, RecursionError) as error:
        raise MapRejected("The answer isn't valid JSON.") from error
    if not isinstance(data, dict):
        raise MapRejected("The answer isn't a JSON object.")

    cards = {}
    for card in valid_items(data, "cards", CardOutput):
        if card.slide in slides and card.id not in cards:
            cards[card.id] = card
    if len(cards) < MIN_CARDS:
        raise MapRejected(f"The answer has {len(cards)} usable cards.")

    links = {}
    for link in valid_items(data, "links", LinkOutput):
        ends = {link.from_card, link.to_card}
        if len(ends) == 2 and ends <= cards.keys():
            links[link.from_card, link.to_card, link.label] = link

    figures = {}
    for figure in valid_items(data, "figures", FigureOutput):
        if figure.card in cards and figure.slide in slides and figure.id not in figures:
            confirmed = appears_in(figure.value, slides[figure.slide])
            figures[figure.id] = CheckedFigure(**figure.model_dump(), confirmed=confirmed)

    weak_spots = []
    for spot in valid_items(data, "weak_spots", WeakSpotOutput):
        if spot.kind == WeakSpot.Kind.NO_EVIDENCE:
            usable = spot.card in cards
            unused = {"figure_a": None, "figure_b": None}
        else:
            usable = is_mismatch(figures.get(spot.figure_a), figures.get(spot.figure_b))
            unused = {"card": None}
        if usable:
            # Fields the kind doesn't use could name something that was dropped.
            weak_spots.append(spot.model_copy(update=unused))

    return ValidMap(
        list(cards.values()), list(links.values()), list(figures.values()), weak_spots
    )


def valid_items(data, key, model):
    items = data.get(key)
    if not isinstance(items, list):
        return
    for item in items:
        try:
            yield model.model_validate(item)
        except ValidationError:
            pass


def is_mismatch(a, b):
    # One figure can't be on two slides, so this also rules out comparing it with itself.
    return bool(
        a
        and b
        and a.confirmed
        and b.confirmed
        and a.slide != b.slide
        and comparable(a.value) != comparable(b.value)
    )


def comparable(value):
    """Makes 1,200 equal to 1200, and 4.20 equal to 4.2.

    shortcut: "£4.2m" and "£4.2 million" still differ, so the AI could report them as
    a mismatch. Convert units to numbers if real maps show it.
    """
    value = re.sub(r"(?<=\d)[,' ](?=\d{3}(?!\d))", "", normalise(value))
    return re.sub(r"\d+\.\d+", lambda number: number[0].rstrip("0").rstrip("."), value)


def appears_in(value, text):
    """Whether a figure is printed in a slide's text, as a whole number.

    shortcut: "234" is found in "1 234" if the space is an ordinary one, because table
    columns look the same. Tell them apart if that confirms wrong figures.
    """
    value = normalise(value)
    # Not after a minus sign: "5%" isn't in "-5%" or "-£5%". A hyphen that follows a
    # number or word is a range or a compound, so "15%" is in "10-15%".
    before = r"(?<![^\w%)]-)(?<![^\w%)]-[^\w\s])"
    if re.match(r"[\d.,^]", value):
        before += r"(?<![\d.^⁄])(?<!\d[,'])"  # Not the end of 112, 4.12 or 1,012.
    elif value.startswith("-"):
        before += r"(?<![\w%)])"  # "-15%" isn't in "10-15%".
    elif value[:1].isalpha():
        before += r"(?<![^\W\d_])"
    after = ""
    if value[-1:].isdigit():
        after = r"(?![.,']?\d)(?!\^)"  # Not the start of 120, 12.5, 12,000 or 12².
    elif value[-1:].isalpha():
        after = r"(?![^\W\d_])"  # "4m" isn't in "4 months".
    # Digits can be grouped with a space or an apostrophe.
    pattern = re.sub(r"\\ |'", "[ ']", re.escape(value))
    # The space gives the minus sign check a character to look at.
    return bool(value) and re.search(before + pattern + after, f" {normalise(text)}") is not None


DASHES_AND_QUOTES = str.maketrans("‐‑‒–−’", "-----'")


def normalise(text):
    """Removes differences in case, Unicode form and spacing around units."""
    # These spaces only join digits, so make them a mark that can't be a column gap.
    text = re.sub(r"(?<=\d)[\u00a0\u2007\u2009\u202f](?=\d{3}(?!\d))", "'", text)
    # NFKC turns 10² into 102 and 1½ into 11⁄2, so mark where the small digits start.
    text = "".join(
        f"^{char}"
        if unicodedata.decomposition(char).startswith(("<super>", "<sub>", "<fraction>"))
        else char
        for char in text
        if unicodedata.category(char) != "Cf"  # Invisible, such as soft hyphens.
    )
    text = unicodedata.normalize("NFKC", text.translate(DASHES_AND_QUOTES)).casefold()
    text = " ".join(text.split())
    # "£ 4.2 m" becomes "£4.2m". Dashes keep their space, which tells a bullet point
    # from a minus sign.
    unit = r"[^\d\s.,'^-]"
    return re.sub(rf"(?<=\d) (?={unit})|(?<={unit}) (?=\d)", "", text)
