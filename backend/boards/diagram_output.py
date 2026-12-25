"""The diagram as the AI returns it, and the checks it must pass before anyone sees it."""

import json
import re
from typing import Annotated

from pydantic import AfterValidator, BaseModel, StringConstraints

from .map_output import (
    ShortText,
    Text,
    appears_in,
    normalise,
    reject_null_characters,
    valid_items,
)

MIN_NODES = 2

# Can be empty, unlike Text.
Label = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=40),
    AfterValidator(reject_null_characters),
]


class DiagramRejected(Exception):
    """The AI's answer can't be used at all."""


class NodeOutput(BaseModel):
    id: Text
    text: ShortText
    notes: list[Text]


class DiagramLinkOutput(BaseModel):
    from_node: Text
    to_node: Text
    label: Label


# Describes the answer to the AI, and is what the browser gets. Not a docstring, because
# Pydantic would send it to the AI as part of the schema.
class DiagramOutput(BaseModel):
    nodes: list[NodeOutput]
    links: list[DiagramLinkOutput]


def validate_diagram(answer, notes, arrows):
    """Returns the usable parts of the AI's answer, or raises DiagramRejected.

    `answer` is JSON text. `notes` and `arrows` are what the AI was sent.
    """
    try:
        data = json.loads(answer)
    except (ValueError, RecursionError) as error:
        raise DiagramRejected("The answer isn't valid JSON.") from error
    if not isinstance(data, dict):
        raise DiagramRejected("The answer isn't a JSON object.")

    texts = {note["id"]: note["text"] for note in notes}
    nodes = {}
    for node in valid_items(data, "nodes", NodeOutput):
        # Without its made-up and repeated notes.
        sources = [id for id in dict.fromkeys(node.notes) if id in texts]
        if not sources or node.id in nodes:
            continue
        own_words = "\n".join(texts[id] for id in sources)
        # Dropping the box would also lose its arrows, so it gets the reader's own words.
        text = node.text if numbers_appear_in(node.text, own_words) else own_words
        nodes[node.id] = node.model_copy(update={"text": text, "notes": sources})
    if len(nodes) < MIN_NODES:
        raise DiagramRejected(f"The answer has {len(nodes)} usable boxes.")

    everything = "\n".join([*texts.values(), *(arrow["label"] for arrow in arrows)])
    links = {}
    for link in valid_items(data, "links", DiagramLinkOutput):
        ends = (link.from_node, link.to_node)
        if len(set(ends)) == 2 and nodes.keys() >= set(ends) and ends not in links:
            # The arrow is still worth having without its label.
            label = link.label if numbers_appear_in(link.label, everything) else ""
            links[ends] = link.model_copy(update={"label": label})

    return DiagramOutput(nodes=list(nodes.values()), links=list(links.values()))


# With its minus sign, but not the dash in "10-15".
NUMBER = re.compile(r"(?:(?<![\w%)])-[^\w\s]?|\^)?\d+(?:[.,'^⁄]\d+)*")


def numbers_appear_in(text, source):
    """Whether every number in the AI's text is in its source. Says nothing about units:
    the AI may write "62 percent" for "62%"."""
    return all(appears_in(number, source) for number in NUMBER.findall(normalise(text)))
