"use client";

import { TriangleAlert, X, ZoomIn } from "lucide-react";
import { type Ref, useEffect, useRef, useState } from "react";
import { SlideTag } from "@/components/map-card";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { MapCard } from "@/lib/map-layout";
import { cardNote, figureNote } from "@/lib/note";
import type { CardWeakSpot } from "@/lib/weak-spots";
import { Slide, type usePdf } from "./slide";
import { AddToNotes, draggableNote, type ToNotes, useCanDrag } from "./to-notes";

type Figure = MapCard["figures"][number];

/** What is behind a card. Covers part of the map, or all of it on a phone. */
export function CardDetails({
  card,
  openAt,
  weakSpots,
  openPdf,
  toNotes,
  onClose,
  ref,
}: {
  card: MapCard;
  /** The slide to show first. */
  openAt: number;
  weakSpots: CardWeakSpot[];
  openPdf: ReturnType<typeof usePdf>;
  toNotes?: ToNotes;
  onClose: () => void;
  ref: Ref<HTMLElement>;
}) {
  // A figure can come from another slide than its card.
  const [slide, setSlide] = useState(openAt);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const slideRef = useRef<HTMLDivElement>(null);

  // For the keyboard and screen readers, which would otherwise have to find the panel.
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);

  function show(number: number) {
    setSlide(number);
    slideRef.current?.scrollIntoView({ block: "nearest" });
  }

  return (
    <section
      ref={ref}
      aria-labelledby="card-title"
      className="absolute inset-y-0 right-0 z-10 flex w-full flex-col gap-5 overflow-y-auto border-l bg-card p-4 text-sm sm:w-100"
      onKeyDown={(event) => {
        // React also passes on keys pressed in the larger slide, which closes itself.
        const inPanel = event.currentTarget.contains(event.target as Element);
        if (event.key === "Escape" && inPanel) onClose();
      }}
    >
      <div className="flex items-start gap-2">
        <h2
          id="card-title"
          ref={headingRef}
          tabIndex={-1}
          className="flex-1 font-heading text-xl leading-snug font-medium outline-none"
        >
          {card.title}
        </h2>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
          <X strokeWidth={1.5} />
        </Button>
      </div>

      <div ref={slideRef} className="flex scroll-mt-4 flex-col gap-2">
        <Slide key={slide} openPdf={openPdf} number={slide} className="max-h-72 max-w-full" />
        <div className="flex items-center justify-between">
          <SlideTag slide={slide} />
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="ghost" size="sm">
                <ZoomIn strokeWidth={1.5} />
                Larger
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-4xl">
              <DialogTitle>Slide {slide}</DialogTitle>
              <DialogDescription className="sr-only">The slide from your PDF</DialogDescription>
              <Slide openPdf={openPdf} number={slide} className="w-full" />
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <p className="leading-relaxed">{card.explanation}</p>
      {toNotes && (
        <div>
          <AddToNotes onAdd={() => toNotes.add(cardNote(card))} />
        </div>
      )}

      {weakSpots.map((spot) => (
        <div key={spot.id} className="flex flex-col gap-2 rounded-lg bg-warning/10 p-3">
          <h3 className="flex items-center gap-2 font-medium text-warning">
            <TriangleAlert strokeWidth={1.5} className="size-4" />
            {spot.figures.length ? "These figures don’t match" : "No evidence found in the PDF"}
          </h3>
          {spot.figures.length > 0 && (
            <ul className="grid grid-cols-2 gap-3">
              {spot.figures.map((figure) => (
                <li key={figure.id} className="flex flex-col items-start gap-1">
                  <span className="text-base font-medium">{figure.value}</span>
                  <span className="text-muted-foreground">{figure.label}</span>
                  <SlideButton slide={figure.slide} shown={slide} onShow={show} />
                </li>
              ))}
            </ul>
          )}
          <p>{spot.explanation}</p>
        </div>
      ))}

      {card.figures.length > 0 && (
        <div>
          <h3 className="font-medium">Key figures</h3>
          <ul className="divide-y">
            {card.figures.map((figure) => (
              <FigureRow
                key={figure.id}
                card={card}
                figure={figure}
                toNotes={toNotes}
                shown={slide}
                onShow={show}
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

type ShowSlide = { shown: number; onShow: (slide: number) => void };

function FigureRow({
  card,
  figure,
  toNotes,
  ...showSlide
}: { card: MapCard; figure: Figure; toNotes?: ToNotes } & ShowSlide) {
  const canDrag = useCanDrag();
  const note = figureNote(card, figure);
  const drag = toNotes && canDrag ? draggableNote(toNotes, note) : undefined;
  return (
    <li {...drag} className={`flex flex-col gap-1 py-2 ${drag ? "cursor-grab" : ""}`}>
      <div className="flex items-baseline gap-3">
        <span className="min-w-0 flex-1 text-muted-foreground">{figure.label}</span>
        <span className="max-w-1/2 text-right font-medium break-words">{figure.value}</span>
        <SlideButton slide={figure.slide} {...showSlide} />
        {toNotes && <AddToNotes name={figure.label} onAdd={() => toNotes.add(note)} />}
      </div>
      {!figure.confirmed && (
        // Not a weak spot: the slide may say "Forty" where the AI wrote "40".
        <p className="text-xs text-muted-foreground">
          Not found word for word on slide {figure.slide}. Check the slide.
        </p>
      )}
    </li>
  );
}

function SlideButton({ slide, shown, onShow }: { slide: number } & ShowSlide) {
  return (
    <button
      type="button"
      aria-label={`Show slide ${slide}`}
      aria-pressed={slide === shown}
      onClick={() => onShow(slide)}
      className="shrink-0 rounded-sm outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <SlideTag slide={slide} />
    </button>
  );
}
