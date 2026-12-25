// Has no React and no Excalidraw in it, so that `npm test` can run it in Node.
import type { MapCard } from "./map-layout.ts";

type Figure = MapCard["figures"][number];

/** Where something in the notes came from. */
export type Source = { card: number; slide: number };

/** Something from the map on its way into the notes. */
export type Note = Source & { text: string };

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

export const slideLink = (slide: number) => `Slide ${slide}`;

export const BOX_WIDTH = 240;

/** A box for Excalidraw's `convertToExcalidrawElements`. It grows to fit its text. */
export const textBox = (text: string) =>
  ({
    type: "rectangle",
    x: 0,
    y: 0,
    width: BOX_WIDTH,
    roundness: { type: 3 }, // What Excalidraw gives a rounded rectangle.
    label: { text, fontSize: 16, textAlign: "left" },
  }) as const;

/** A box that is linked to its source. */
export function noteBox({ text, card, slide }: Note) {
  const tag = slideLink(slide);
  const customData = { card, slide };
  const box = textBox(`${text}\n${tag}`);
  return {
    ...box,
    // Excalidraw shows the link as it is written, and customData is what it stands for.
    link: tag,
    customData,
    label: { ...box.label, customData }, // The text can be taken out of its box.
  };
}

/** What a link in the notes stands for, or null if it is an ordinary link. */
export function noteSource({
  link,
  customData,
}: {
  link: string | null;
  customData?: Record<string, unknown>;
}): Source | null {
  const { card, slide } = customData ?? {};
  if (!Number.isInteger(card) || !Number.isInteger(slide)) return null;
  // The user can point the link somewhere else, and customData would stay behind.
  if (link !== slideLink(slide as number)) return null;
  return { card, slide } as Source;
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
