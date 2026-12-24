"use client";

import { Check, Plus } from "lucide-react";
import { type DragEvent, useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import type { Note, Source } from "@/lib/note";

/** Puts a note on the canvas: at a point in the window, or in the middle of what is showing. */
export type AddNote = (note: Note, at?: { clientX: number; clientY: number }) => void;

/** How the map sends things to the notes. There is none on a read-only board. */
export type ToNotes = {
  add: AddNote;
  /** Remembers what is being dragged, until it is null. */
  drag: (note: Note | null) => void;
};

/** Shows a source on the map. Returns false if its card isn't on this map. */
export type ShowSource = (source: Source) => boolean;

/** Marks a drag as ours. The note itself stays in the page, so other pages can't send one. */
export const NOTE_DRAG = "application/x-deckmap-note";

// Notes and map side by side (Tailwind's `xl`). On touch screens a drag moves the map.
const DRAG_QUERY = "(min-width: 80rem) and (pointer: fine)";

export function useCanDrag() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(DRAG_QUERY);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(DRAG_QUERY).matches,
  );
}

/** Attributes that let an element be dragged into the notes. */
export function draggableNote(toNotes: ToNotes, note: Note) {
  return {
    draggable: true,
    onDragStart(event: DragEvent) {
      event.dataTransfer.setData(NOTE_DRAG, "note");
      event.dataTransfer.effectAllowed = "copy";
      toNotes.drag(note);
    },
    onDragEnd: () => toNotes.drag(null),
  };
}

/** For phones and the keyboard, which can't drag. */
export function AddToNotes({ onAdd, name }: { onAdd: () => void; name?: string }) {
  const [added, setAdded] = useState(0);

  // The notes may be behind the other tab, so the button says that it worked.
  useEffect(() => {
    if (!added) return;
    const timer = setTimeout(() => setAdded(0), 2_000);
    return () => clearTimeout(timer);
  }, [added]);

  const Icon = added ? Check : Plus;
  return (
    <>
      <Button
        variant={name ? "ghost" : "outline"}
        size={name ? "icon-sm" : "sm"}
        className={name && "-my-1 self-start"} // Level with the first line of its row.
        aria-label={name && `Add ${name} to notes`}
        title={name && "Add to notes"}
        onClick={() => {
          onAdd();
          setAdded((count) => count + 1);
        }}
      >
        <Icon strokeWidth={1.5} />
        {!name && (added ? "Added to notes" : "Add to notes")}
      </Button>
      <span role="status" className="sr-only">
        {added > 0 && "Added to notes"}
      </span>
    </>
  );
}
