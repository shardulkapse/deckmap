// Has no React and no Excalidraw code in it, so that `npm test` can run it in Node.
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { layoutMap } from "./map-layout.ts";
import { BOX_WIDTH, noteBox, noteSource, slideLink, type Source, textBox } from "./note.ts";

// The same limits as DiagramRequestSerializer in Django.
export const MIN_NOTES = 2;
const MAX_NOTES = 30;
const MAX_TEXT = 1000;
const MAX_ARROWS = 60;
const MAX_LABEL = 200;

/** A note on the canvas. Its ID only lasts for one request. */
export type SelectedNote = {
  id: string;
  text: string;
  source: Source | null;
  element: ExcalidrawElement;
};

export type DiagramRequest = {
  notes: { id: string; text: string }[];
  arrows: { from_note: string; to_note: string; label: string }[];
};

/** What Django returns. `notes` are the IDs of the notes a box was made from. */
export type Diagram = {
  nodes: { id: string; text: string; notes: string[] }[];
  links: { from_node: string; to_node: string; label: string }[];
};

/** The selected text, in boxes or on its own. The labels of arrows aren't notes. */
export function selectedNotes(
  elements: readonly ExcalidrawElement[],
  selected: Readonly<Record<string, boolean>>,
) {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const notes: SelectedNote[] = [];
  for (const element of elements) {
    if (element.type !== "text" || element.isDeleted) continue;
    const box = element.containerId ? byId.get(element.containerId) : element;
    if (!box || box.isDeleted || box.type === "arrow" || !selected[box.id]) continue;

    const source = noteSource(box);
    // The AI is never told the slide, so it can't get it wrong.
    const tag = source ? slideLink(source.slide) : "";
    const whole = element.originalText.trim();
    const text = (whole.endsWith(tag) ? whole.slice(0, whole.length - tag.length) : whole).trim();
    if (text) notes.push({ id: `n${notes.length + 1}`, text, source, element: box });
  }
  return notes;
}

/** What to send to Django, with the arrows between the notes whether or not they are selected. */
export function diagramRequest(
  notes: SelectedNote[],
  elements: readonly ExcalidrawElement[],
): DiagramRequest {
  const ids = new Map(notes.map((note) => [note.element.id, note.id]));
  const arrows: DiagramRequest["arrows"] = [];
  for (const arrow of elements) {
    if (arrow.type !== "arrow" || arrow.isDeleted) continue;
    let from = ids.get(arrow.startBinding?.elementId ?? "");
    let to = ids.get(arrow.endBinding?.elementId ?? "");
    if (!from || !to || from === to) continue;
    // Drawn from its tip to its tail.
    if (arrow.startArrowhead && !arrow.endArrowhead) [from, to] = [to, from];
    const label = elements.find(
      (element) =>
        element.type === "text" && !element.isDeleted && element.containerId === arrow.id,
    );
    arrows.push({
      from_note: from,
      to_note: to,
      label: label?.type === "text" ? label.originalText.slice(0, MAX_LABEL) : "",
    });
  }
  return {
    notes: notes.map(({ id, text }) => ({ id, text })),
    arrows: arrows.slice(0, MAX_ARROWS),
  };
}

/** Why these notes can't be sent, or null. */
export function selectionProblem(notes: SelectedNote[]) {
  if (notes.length > MAX_NOTES) {
    return `Select up to ${MAX_NOTES} notes. You have selected ${notes.length}.`;
  }
  const long = notes.find(({ text }) => text.length > MAX_TEXT);
  if (long) return `${quote(long.text)} is too long. Use up to ${MAX_TEXT} characters in a note.`;
  return null;
}

/** Boxes for Excalidraw's `convertToExcalidrawElements`, not placed yet. */
export function diagramBoxes({ nodes }: Diagram, notes: SelectedNote[]) {
  return nodes.map(({ id, text, notes: from }) => {
    const sources = new Map<string, Source>();
    for (const { id: note, source } of notes) {
      if (source && from.includes(note)) sources.set(`${source.card}/${source.slide}`, source);
    }
    const [first, ...others] = sources.values();
    if (first && !others.length) return { ...noteBox({ text, ...first }), id };
    // An element has one link, so with several sources the slides are only named.
    const slides = new Set([...sources.values()].map(({ slide }) => slide).sort((a, b) => a - b));
    const tag = [...slides].map(slideLink).join(", ");
    return { ...textBox(tag ? `${text}\n${tag}` : text), id };
  });
}

/** Places the boxes, whose heights Excalidraw has measured, and joins them with arrows. */
export function placeDiagram<Box extends { id: string }>(
  boxes: Box[],
  heights: number[],
  links: Diagram["links"],
) {
  const index = new Map(boxes.map(({ id }, i) => [id, i]));
  const placed = layoutMap(
    {
      cards: boxes.map((box, id) => ({ id, box })),
      links: links.map(({ from_node, to_node, label }, id) => ({
        id,
        from_card: index.get(from_node)!,
        to_card: index.get(to_node)!,
        label,
      })),
    },
    // Further apart than on the map, because labels are bigger here.
    { width: BOX_WIDTH, height: ({ id }) => heights[id], ranksep: 72 },
  );
  return {
    boxes: placed.cards.map(({ card, x, y }) => ({
      ...card.box,
      x,
      y,
      height: heights[card.id],
    })),
    arrows: placed.links.map(({ link, points }) => ({
      type: "arrow" as const,
      x: points[0].x,
      y: points[0].y,
      points: points.map(({ x, y }): [number, number] => [x - points[0].x, y - points[0].y]),
      roundness: { type: 2 as const }, // A curve, as Excalidraw draws them by default.
      start: { id: boxes[link.from_card].id },
      end: { id: boxes[link.to_card].id },
      ...(link.label && { label: { text: link.label, fontSize: 14 } }),
    })),
  };
}

/** Says that it worked, and which notes the AI left out. */
export function diagramAdded({ nodes }: Diagram, notes: SelectedNote[]) {
  const used = new Set(nodes.flatMap((node) => node.notes));
  const missing = notes.filter(({ id }) => !used.has(id));
  if (!missing.length) return "Diagram added beside your notes.";
  const names = missing.slice(0, 3).map(({ text }) => quote(text));
  if (missing.length > 3) names.push(`and ${missing.length - 3} more`);
  const count = missing.length === 1 ? "1 note isn’t" : `${missing.length} notes aren’t`;
  return `Diagram added beside your notes, but ${count} in it: ${names.join(", ")}`;
}

function quote(text: string) {
  const line = text.replace(/\s+/g, " ");
  return `“${line.length > 40 ? `${line.slice(0, 40).trimEnd()}…` : line}”`;
}
