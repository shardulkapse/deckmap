// Has no React and no Excalidraw in it, so that `npm test` can run it in Node.
import type { MapCard } from "./map-layout.ts";

type Figure = MapCard["figures"][number];

/** Something from the map on its way into the notes. */
export type Note = { text: string; card: number; slide: number };

export const cardNote = ({ id, title, slide }: MapCard): Note => ({
  text: title,
  card: id,
  slide,
});

/** Has the figure's own slide, which can differ from its card's. */
export const figureNote = (card: MapCard, { value, label, slide }: Figure): Note => ({
  text: `${value}\n${label}`,
  card: card.id,
  slide,
});

/** A box for Excalidraw's `convertToExcalidrawElements`. It grows to fit its text. */
export function noteBox({ text, card, slide }: Note) {
  const tag = `Slide ${slide}`;
  const customData = { card, slide };
  return {
    type: "rectangle",
    x: 0,
    y: 0,
    width: 240,
    roundness: { type: 3 }, // What Excalidraw gives a rounded rectangle.
    // Excalidraw shows the link as it is written, and customData is what it stands for.
    link: tag,
    customData,
    label: {
      text: `${text}\n${tag}`,
      fontSize: 16,
      textAlign: "left",
      customData, // The text can be taken out of its box.
    },
  } as const;
}

type Box = { x: number; y: number; width: number; height: number };

/** Moves a new note down until it covers nothing. */
export function freeSpot({ x, y, width, height }: Box, taken: readonly Box[]) {
  const covered = () =>
    taken.find(
      (other) =>
        x < other.x + other.width &&
        other.x < x + width &&
        y < other.y + other.height &&
        other.y < y + height,
    );
  for (let other = covered(); other; other = covered()) y = other.y + other.height + 16;
  return { x, y };
}
