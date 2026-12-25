"use client";

import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  getCommonBounds,
} from "@excalidraw/excalidraw";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api";
import {
  type Diagram,
  diagramAdded,
  diagramBoxes,
  type DiagramRequest,
  diagramRequest,
  MIN_NOTES,
  placeDiagram,
  selectedNotes,
  type SelectedNote,
  selectionProblem,
} from "@/lib/diagram";
import { freeSpot } from "@/lib/note";
import type { SceneElements } from "./scene";

/** Asks Django for a diagram. */
export type RequestDiagram = (request: DiagramRequest, signal: AbortSignal) => Promise<Diagram>;

/** Turns the selected notes into a diagram. Never changes the notes themselves. */
export function useDiagram(
  apiRef: RefObject<ExcalidrawImperativeAPI | null>,
  request?: RequestDiagram,
) {
  const [hasNotes, setHasNotes] = useState(false);
  const [making, setMaking] = useState(false);
  const [message, setMessage] = useState("");
  const waitRef = useRef<AbortController>(null);

  useEffect(() => () => waitRef.current?.abort(), []);

  /** Call this on every change to the canvas. */
  function follow(elements: SceneElements, selected: Readonly<Record<string, boolean>>) {
    setHasNotes(
      // Counts first, because the canvas also changes whenever the pointer moves.
      Object.keys(selected).length >= MIN_NOTES &&
        selectedNotes(elements, selected).length >= MIN_NOTES,
    );
  }

  async function make() {
    const api = apiRef.current;
    if (!api || !request || waitRef.current) return; // Each request uses up a daily call.
    const say = (text: string, duration?: number) => {
      api.setToast({ message: text, closable: true, duration });
      setMessage(text); // Excalidraw's own message isn't announced by screen readers.
    };
    const elements = api.getSceneElements();
    const notes = selectedNotes(elements, api.getAppState().selectedElementIds);
    if (notes.length < MIN_NOTES) return;
    const problem = selectionProblem(notes);
    if (problem) return say(problem);

    const wait = new AbortController();
    waitRef.current = wait;
    setMaking(true);
    setMessage("");
    // Now, because the notes can be moved or deleted in the meantime.
    const [, top, right] = getCommonBounds(notes.map((note) => note.element));
    try {
      const diagram = await request(diagramRequest(notes, elements), wait.signal);
      await addDiagram(api, diagram, notes, { x: right + 80, y: top }, wait.signal);
      if (!wait.signal.aborted) say(diagramAdded(diagram, notes), Infinity);
    } catch (error) {
      // Stays until it is closed: on a phone, the notes may be behind the other tab.
      if (!wait.signal.aborted) say(errorMessage(error), Infinity);
    } finally {
      if (waitRef.current === wait) {
        waitRef.current = null;
        setMaking(false);
      }
    }
  }

  function cancel() {
    waitRef.current?.abort();
    waitRef.current = null;
    setMaking(false);
    setMessage("Cancelled");
  }

  return {
    follow,
    button: request && (
      // One above the other, because there is only room for one beside the toolbar.
      // On a phone there is no room at all, so both go below it.
      <div className="flex flex-col items-end gap-2 [.excalidraw--mobile_&]:absolute [.excalidraw--mobile_&]:top-12 [.excalidraw--mobile_&]:left-0 [.excalidraw--mobile_&]:items-start">
        {(making || hasNotes) && (
          <Button
            size="sm"
            // Not `disabled`, which would lose keyboard focus.
            aria-disabled={making}
            className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
            title="Sends the selected notes to Google’s AI, which may use them to improve its products"
            onClick={() => void make()}
          >
            {making ? "Making…" : "Make diagram"}
          </Button>
        )}
        {making && (
          <Button
            variant="outline"
            size="sm"
            title="Stops waiting. It still counts towards today’s limit."
            onClick={cancel}
          >
            Cancel
          </Button>
        )}
        <span role="status" className="sr-only">
          {making ? "Making a diagram" : message}
        </span>
      </div>
    ),
  };
}

async function addDiagram(
  api: ExcalidrawImperativeAPI,
  diagram: Diagram,
  notes: SelectedNote[],
  spot: { x: number; y: number },
  signal: AbortSignal,
) {
  const boxes = diagramBoxes(diagram, notes);
  // As in addNote: text is measured wrongly if the font isn't there yet.
  const text = boxes.map((box) => box.label.text).join("");
  await document.fonts.load("16px Excalifont", text).catch(() => {});
  if (signal.aborted) return;

  // Converted twice, because the layout needs the heights that Excalidraw works out.
  const heights = convertToExcalidrawElements(boxes)
    .filter(({ type }) => type === "rectangle")
    .map(({ height }) => height);
  const placed = placeDiagram(boxes, heights, diagram.links);
  const made = convertToExcalidrawElements([
    ...placed.boxes,
    ...placed.arrows,
  ] as ExcalidrawElementSkeleton[]);

  const [left, top, right, bottom] = getCommonBounds(made);
  const { x, y } = freeSpot(
    { ...spot, width: right - left, height: bottom - top },
    api.getSceneElements(),
  );
  const added = made.map((element) => ({
    ...element,
    x: element.x + x - left,
    y: element.y + y - top,
  }));
  const { editingTextElement, newElement } = api.getAppState();
  const isBusy = editingTextElement !== null || newElement !== null;
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), ...added],
    // Nothing is selected, or Excalidraw's style panel would open over the diagram.
    ...(!isBusy && { appState: { selectedElementIds: {} } }),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY, // One step to undo.
  });
  // Doesn't move the canvas under someone who is typing or drawing.
  if (!isBusy) api.scrollToContent(added, { fitToContent: true, animate: true });
}
