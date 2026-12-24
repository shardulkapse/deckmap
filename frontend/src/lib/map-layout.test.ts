import assert from "node:assert/strict";
import { test } from "node:test";
import { CARD, curve, layoutMap, type MapCard, type MapLink } from "./map-layout.ts";

function makeMap(cardCount: number, links: [from: number, to: number, label?: string][]) {
  return {
    cards: Array.from(
      { length: cardCount },
      (_, id): MapCard => ({ id, slide: 1, title: "Title", explanation: "Why", figures: [] }),
    ),
    links: links.map(
      ([from_card, to_card, label = "supports"], id): MapLink => ({
        id, from_card, to_card, label,
      }),
    ),
  };
}

// The shape of a real map: 13 cards, 17 links and a loop (6, 7, 8).
const real = makeMap(13, [
  [0, 1, "leads to"], [2, 9], [2, 12], [3, 4, "leads to"], [4, 1, "part of"], [4, 5],
  [6, 1, "part of"], [6, 7, "leads to"], [6, 9, "leads to"], [7, 8], [8, 1, "part of"],
  [8, 6, "contrasts with"], [9, 1], [10, 1, "part of"], [10, 11, "leads to"], [10, 12],
  [11, 2, "depends on"],
]);

const maps = {
  real,
  "no links": makeMap(5, []),
  "both ways, and twice the same way": makeMap(3, [[0, 1], [1, 0], [0, 1, "leads to"], [1, 2]]),
  "one card linked to all the others": makeMap(
    15,
    Array.from({ length: 14 }, (_, i): [number, number] => [0, i + 1]),
  ),
  "everything linked": makeMap(
    8,
    Array.from({ length: 56 }, (_, i): [number, number] => [
      Math.floor(i / 7),
      (Math.floor(i / 7) + 1 + (i % 7)) % 8,
    ]),
  ),
};

/** Whether two boxes share any space, ignoring edges that only touch. */
function overlap(a: { x: number[]; y: number[] }, b: { x: number[]; y: number[] }) {
  return (["x", "y"] as const).every(
    (axis) =>
      Math.min(...a[axis]) < Math.max(...b[axis]) - 0.01 &&
      Math.max(...a[axis]) > Math.min(...b[axis]) + 0.01,
  );
}

const box = ({ x, y }: { x: number; y: number }) => ({
  x: [x, x + CARD.width],
  y: [y, y + CARD.height],
});

for (const [name, map] of Object.entries(maps)) {
  test(`cards don't overlap, and no arrow goes behind one: ${name}`, () => {
    const { cards, links } = layoutMap(map);
    assert.equal(cards.length, map.cards.length);
    assert.equal(links.length, map.links.length);
    cards.forEach((a, i) =>
      cards.slice(i + 1).forEach((b) => assert.ok(!overlap(box(a), box(b)))),
    );
    for (const { link, points, label } of links) {
      for (let i = 1; i < points.length; i++) {
        // The curve between two points stays inside the box they make.
        const part = {
          x: [points[i - 1].x, points[i].x],
          y: [points[i - 1].y, points[i].y],
        };
        for (const card of cards) {
          assert.ok(!overlap(part, box(card)), `link ${link.id} crosses card ${card.card.id}`);
        }
      }
      assert.ok(
        points.some(({ x, y }, i) => {
          const last = points[Math.max(i - 1, 0)];
          const level = last.y === y;
          return y === label.y && (x === label.x || (level && (x - label.x) * (last.x - label.x) < 0));
        }),
        "the label is on its arrow, at a point or on a level stretch",
      );
    }
  });
}

test("arrows join the sides of their two cards", () => {
  const { cards, links } = layoutMap(real);
  for (const { link, points } of links) {
    const from = cards[link.from_card];
    const to = cards[link.to_card];
    const forwards = to.x > from.x;
    assert.deepEqual(points[0], {
      x: from.x + (forwards ? CARD.width : 0),
      y: from.y + CARD.height / 2,
    });
    assert.deepEqual(points.at(-1), {
      x: to.x + (forwards ? 0 : CARD.width),
      y: to.y + CARD.height / 2,
    });
  }
});

test("the same map always gives the same layout", () => {
  assert.deepEqual(layoutMap(real), layoutMap(structuredClone(real)));
});

test("a curve goes through its points", () => {
  assert.equal(
    curve([{ x: 0, y: 0 }, { x: 10, y: 20 }, { x: 20, y: 20 }]),
    "M 0 0 C 5 0 5 20 10 20 C 15 20 15 20 20 20",
  );
});
