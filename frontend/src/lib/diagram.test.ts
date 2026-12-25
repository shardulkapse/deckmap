import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import {
  type Diagram,
  diagramAdded,
  diagramBoxes,
  diagramRequest,
  placeDiagram,
  selectedNotes,
  selectionProblem,
} from "./diagram.ts";

const element = (fields: object) => ({ isDeleted: false, link: null, ...fields }) as ExcalidrawElement;

/** A box with text in it, as it is on the canvas. */
const box = (id: string, text: string, fields: object = {}) => [
  element({ id, type: "rectangle", ...fields }),
  element({ id: `${id}-text`, type: "text", containerId: id, originalText: text }),
];
const fromSlide = (card: number, slide: number) => ({
  link: `Slide ${slide}`,
  customData: { card, slide },
});
const arrow = (id: string, from: string | null, to: string | null, fields: object = {}) =>
  element({
    id,
    type: "arrow",
    startBinding: from && { elementId: from },
    endBinding: to && { elementId: to },
    startArrowhead: null,
    endArrowhead: "arrow",
    ...fields,
  });
const select = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, true]));

const canvas = [
  ...box("a", "62%\nReplied\nSlide 9", fromSlide(1, 9)),
  ...box("b", "My own idea"),
  element({ id: "c", type: "text", containerId: null, originalText: "Loose text" }),
  arrow("ab", "a", "b"),
  element({ id: "ab-text", type: "text", containerId: "ab", originalText: "suggests" }),
];
const all = select("a", "b", "c", "ab");

test("notes are the selected text, without its slide", () => {
  const notes = selectedNotes(canvas, all);
  assert.deepEqual(
    notes.map(({ id, text, source }) => ({ id, text, source })),
    [
      { id: "n1", text: "62%\nReplied", source: { card: 1, slide: 9 } },
      { id: "n2", text: "My own idea", source: null },
      { id: "n3", text: "Loose text", source: null },
    ],
  );
  assert.equal(notes[0].element.id, "a");
});

test("things that aren't notes are left out", () => {
  const elements = [
    ...box("gone", "Deleted", { isDeleted: true }),
    ...box("empty", "  "),
    ...box("only-tag", "Slide 7", fromSlide(1, 7)),
    element({ id: "drawing", type: "freedraw" }),
    ...canvas,
  ];
  const selected = { ...select("gone", "empty", "only-tag", "drawing", "ab", "a"), b: false };
  assert.deepEqual(selectedNotes(elements, selected).map(({ element }) => element.id), ["a"]);
});

test("arrows between the notes are sent, in the direction they point", () => {
  const elements = [
    ...canvas,
    arrow("backwards", "a", "c", { startArrowhead: "arrow", endArrowhead: null }),
    arrow("loose", "a", null),
    arrow("to-itself", "a", "a"),
    arrow("deleted", "a", "b", { isDeleted: true }),
    arrow("outside", "a", "other"),
  ];
  assert.deepEqual(diagramRequest(selectedNotes(elements, select("a", "b", "c")), elements), {
    notes: [
      { id: "n1", text: "62%\nReplied" },
      { id: "n2", text: "My own idea" },
      { id: "n3", text: "Loose text" },
    ],
    arrows: [
      { from_note: "n1", to_note: "n2", label: "suggests" },
      { from_note: "n3", to_note: "n1", label: "" },
    ],
  });
});

test("too many notes, or one that is too long, are caught before a call is used", () => {
  const many = (count: number, text = "A") =>
    selectedNotes(
      Array.from({ length: count }, (_, i) => box(`${i}`, text)).flat(),
      select(...Array.from({ length: count }, (_, i) => `${i}`)),
    );
  assert.equal(selectionProblem(many(30)), null);
  assert.match(selectionProblem(many(31)) ?? "", /up to 30 notes/);
  assert.equal(selectionProblem(many(2, "x".repeat(1000))), null);
  assert.match(selectionProblem(many(2, "x".repeat(1001))) ?? "", /is too long/);
});

const node = (id: string, ...notes: string[]) => ({ id, text: "Point", notes });

test("a box keeps the link of its notes only if they share one source", () => {
  const elements = [
    ...box("a", "A\nSlide 9", fromSlide(1, 9)),
    ...box("b", "B\nSlide 9", fromSlide(1, 9)),
    ...box("c", "C\nSlide 7", fromSlide(2, 7)),
    ...box("d", "Mine"),
  ];
  const notes = selectedNotes(elements, select("a", "b", "c", "d"));
  const nodes = [node("b1", "n1", "n2", "n4"), node("b2", "n1", "n3"), node("b3", "n4")];
  const boxes = diagramBoxes({ nodes, links: [] }, notes).map((made) => ({
    id: made.id,
    text: made.label.text,
    link: "link" in made ? made.link : null,
    customData: "customData" in made ? made.customData : null,
  }));
  assert.deepEqual(boxes, [
    { id: "b1", text: "Point\nSlide 9", ...fromSlide(1, 9) },
    { id: "b2", text: "Point\nSlide 7, Slide 9", link: null, customData: null },
    { id: "b3", text: "Point", link: null, customData: null },
  ]);
});

test("boxes of different heights don't overlap, and arrows join their sides", () => {
  const boxes = ["b1", "b2", "b3"].map((id) => ({ id }));
  const heights = [60, 300, 90];
  const placed = placeDiagram(boxes, heights, [
    { from_node: "b1", to_node: "b2", label: "leads to" },
    { from_node: "b1", to_node: "b3", label: "" },
  ]);
  const [from, tall, small] = placed.boxes;
  assert.deepEqual(placed.boxes.map(({ height }) => height), heights);
  assert.equal(tall.x, small.x);
  const [upper, lower] = tall.y < small.y ? [tall, small] : [small, tall];
  assert.ok(upper.y + upper.height < lower.y);

  placed.arrows.forEach((made, i) => {
    const to = placed.boxes[i + 1];
    const [x, y] = made.points.at(-1)!;
    assert.deepEqual(made.points[0], [0, 0]);
    assert.deepEqual([made.x, made.y], [from.x + 240, from.y + from.height / 2]);
    assert.ok(Math.abs(made.x + x - to.x) < 0.01);
    assert.ok(Math.abs(made.y + y - (to.y + to.height / 2)) < 0.01);
    assert.deepEqual([made.start.id, made.end.id], ["b1", to.id]);
  });
  assert.equal("label" in placed.arrows[0], true);
  assert.equal("label" in placed.arrows[1], false);
});

test("the user is told which notes were left out", () => {
  const notes = selectedNotes(canvas, all);
  const diagram = (...used: string[]): Diagram => ({ nodes: [node("b1", ...used)], links: [] });
  assert.equal(diagramAdded(diagram("n1", "n2", "n3"), notes), "Diagram added beside your notes.");
  assert.equal(
    diagramAdded(diagram("n2", "n3"), notes),
    "Diagram added beside your notes, but 1 note isn’t in it: “62% Replied”",
  );
  const many = Array.from({ length: 5 }, () => notes).flat().map((note, i) => ({ ...note, id: `${i}` }));
  assert.match(diagramAdded(diagram("0"), many), /14 notes aren’t in it: .+, and 11 more$/);
});
