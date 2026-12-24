import { MapCard } from "@/components/map-card";
import { CARD, curve, layoutMap } from "@/lib/map-layout";

// Invented, so that nobody's document is on the home page.
const cards = [
  { id: 1, slide: 2, title: "Most car trips in the city are under 3 km" },
  { id: 2, slide: 5, title: "Protected lanes make new riders feel safe" },
  { id: 3, slide: 6, title: "Bike share can replace short car trips" },
  { id: 4, slide: 8, title: "Ridership doubled in the first year" },
  { id: 5, slide: 11, title: "Air is cleaner around schools", weak: true },
];
const links = [
  { id: 1, from_card: 1, to_card: 3, label: "supports" },
  { id: 2, from_card: 2, to_card: 3, label: "supports" },
  { id: 3, from_card: 3, to_card: 4, label: "leads to" },
  { id: 4, from_card: 3, to_card: 5, label: "leads to" },
];

const placed = layoutMap({ cards, links });
const width = Math.max(...placed.cards.map(({ x }) => x)) + CARD.width;
const height = Math.max(...placed.cards.map(({ y }) => y)) + CARD.height;

/** A picture of a map with its middle card selected. Phones show the middle of it. */
export function MapPreview() {
  return (
    <div
      role="img"
      aria-label="Example map of a PDF about bike sharing: five cards joined by labelled arrows, each with its slide number. One has a weak spot."
      className="flex w-full max-w-4xl justify-center overflow-hidden rounded-xl border py-8"
    >
      <div className="relative shrink-0 max-lg:[zoom:0.75]" style={{ width, height }}>
        <svg className="absolute size-full overflow-visible fill-none stroke-primary stroke-[1.5]">
          <marker
            id="preview-arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" className="fill-primary stroke-none" />
          </marker>
          {placed.links.map(({ link, points }) => (
            <path key={link.id} d={curve(points)} markerEnd="url(#preview-arrow)" />
          ))}
        </svg>
        {placed.links.map(({ link, label }) => (
          <span
            key={link.id}
            className="absolute -translate-1/2 bg-background px-1 text-xs font-medium whitespace-nowrap text-primary"
            style={{ left: label.x, top: label.y }}
          >
            {link.label}
          </span>
        ))}
        {placed.cards.map(({ card, x, y }) => (
          <div key={card.id} className="absolute" style={{ left: x, top: y, ...CARD }}>
            <MapCard
              title={card.title}
              slide={card.slide}
              weak={card.weak}
              selected={card.id === 3}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
