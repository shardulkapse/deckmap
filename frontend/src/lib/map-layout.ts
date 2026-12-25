// Has no React in it, so that `npm test` can run it in Node.
import { Graph, layout } from "@dagrejs/dagre";

/** What Django returns for a map. Slides are numbers, and the rest refer to IDs. */
export type BoardMap = {
  cards: MapCard[];
  links: MapLink[];
  weak_spots: WeakSpot[];
};

export type MapCard = {
  id: number;
  slide: number;
  title: string;
  explanation: string;
  figures: { id: number; slide: number; label: string; value: string; confirmed: boolean }[];
};

/** Reads as a sentence: from_card, label, to_card. */
export type MapLink = { id: number; from_card: number; to_card: number; label: string };

export type WeakSpot = {
  id: number;
  kind: "no_evidence" | "figure_mismatch";
  card: number | null;
  figure_a: number | null;
  figure_b: number | null;
  explanation: string;
};

type Point = { x: number; y: number };

/** Every card is this size, so the layout doesn't have to wait for the page to draw them. */
export const CARD = { width: 208, height: 112 };

/**
 * Places the cards in columns from left to right, following the arrows. The same map
 * always gives the same layout, so no positions are stored. Cards can differ in height
 * but not in width.
 */
export function layoutMap<Card extends { id: number }>(
  { cards, links }: { cards: Card[]; links: MapLink[] },
  {
    width,
    height,
    ranksep,
  }: { width: number; height: (card: Card) => number; ranksep: number } = {
    width: CARD.width,
    height: () => CARD.height,
    ranksep: 32,
  },
) {
  // A multigraph, because two cards can be linked in more than one way.
  const graph = new Graph({ multigraph: true });
  graph.setGraph({ rankdir: "LR", nodesep: 24, edgesep: 24, ranksep });
  for (const card of cards) {
    graph.setNode(`${card.id}`, { width, height: height(card) });
  }
  for (const link of links) {
    // Leaves room for the label. An estimate is enough, as there are only six of them.
    const label = { width: link.label.length * 6.5 + 12, height: 20, labelpos: "c" };
    graph.setEdge(`${link.from_card}`, `${link.to_card}`, label, `${link.id}`);
  }
  layout(graph);

  const centre = (id: number): Point => graph.node(`${id}`);
  const columns = new Set(cards.map((card) => centre(card.id).x));
  return {
    cards: cards.map((card) => ({
      card,
      x: centre(card.id).x - width / 2,
      y: centre(card.id).y - height(card) / 2,
    })),
    links: links.map((link) => {
      const edge = graph.edge(`${link.from_card}`, `${link.to_card}`, `${link.id}`);
      const from = centre(link.from_card);
      const to = centre(link.to_card);
      // Half a card, in the direction of the arrow. Those that close a loop go left.
      const half = (Math.sign(to.x - from.x) * width) / 2;
      return {
        link,
        label: { x: edge.x, y: edge.y } as Point,
        points: [
          { x: from.x + half, y: from.y },
          // The ends are replaced, so that arrows leave and arrive at the sides of cards.
          ...(edge.points as Point[]).slice(1, -1).flatMap(({ x, y }) =>
            // Stays level past a column of cards, so it never goes behind one.
            columns.has(x) ? [{ x: x - half, y }, { x: x + half, y }] : [{ x, y }],
          ),
          { x: to.x - half, y: to.y },
        ],
      };
    }),
  };
}

/** An SVG path through the points that is level at each one. */
export function curve([first, ...rest]: Point[]) {
  let previous = first;
  return rest.reduce((path, point) => {
    const middle = (previous.x + point.x) / 2;
    path += ` C ${middle} ${previous.y} ${middle} ${point.y} ${point.x} ${point.y}`;
    previous = point;
    return path;
  }, `M ${first.x} ${first.y}`);
}
