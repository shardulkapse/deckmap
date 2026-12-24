import type { BoardMap, MapCard } from "./map-layout.ts";

type Figure = MapCard["figures"][number];

/** Has two figures if they don't match, and none if a claim lacks evidence. */
export type CardWeakSpot = { id: number; explanation: string; figures: Figure[] };

/** The weak spots to show on each card. A mismatch is on both cards its figures are from. */
export function weakSpotsByCard({ cards, weak_spots }: BoardMap) {
  const figures = cards.flatMap((card) =>
    card.figures.map((figure) => ({ figure, cardId: card.id })),
  );
  const byCard = new Map<number, CardWeakSpot[]>();
  for (const { id, explanation, card, figure_a, figure_b } of weak_spots) {
    const pair = [figure_a, figure_b].flatMap((figureId) =>
      figures.filter(({ figure }) => figure.id === figureId),
    );
    const spot = { id, explanation, figures: pair.map(({ figure }) => figure) };
    // A set, because both figures can be on the same card.
    for (const cardId of new Set(card === null ? pair.map(({ cardId }) => cardId) : [card])) {
      byCard.set(cardId, [...(byCard.get(cardId) ?? []), spot]);
    }
  }
  return byCard;
}
