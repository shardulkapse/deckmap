import assert from "node:assert/strict";
import { test } from "node:test";
import type { BoardMap, WeakSpot } from "./map-layout.ts";
import { weakSpotsByCard } from "./weak-spots.ts";

const figure = (id: number, slide: number, value: string) => ({
  id, slide, label: "Revenue", value, confirmed: true,
});
const a = figure(10, 1, "£4.2m");
const b = figure(11, 3, "£4.5m");
const c = figure(12, 4, "£4.9m");

const card = (id: number, figures = [] as (typeof a)[]) => ({
  id, slide: 1, title: "Title", explanation: "Why", figures,
});

const spot = (id: number, fields: Partial<WeakSpot>): WeakSpot => ({
  id, kind: "no_evidence", card: null, figure_a: null, figure_b: null, explanation: `Why ${id}`,
  ...fields,
});

const mismatch = (id: number, figure_a: number, figure_b: number) =>
  spot(id, { kind: "figure_mismatch", figure_a, figure_b });

function group(...weak_spots: WeakSpot[]) {
  const map: BoardMap = { cards: [card(1, [a, c]), card(2, [b]), card(3)], links: [], weak_spots };
  return Object.fromEntries(weakSpotsByCard(map));
}

test("a claim without evidence is on its own card", () => {
  assert.deepEqual(group(spot(1, { card: 3 })), {
    3: [{ id: 1, explanation: "Why 1", figures: [] }],
  });
});

test("a mismatch is on both cards, with its figures in order", () => {
  const expected = [{ id: 1, explanation: "Why 1", figures: [b, a] }];
  assert.deepEqual(group(mismatch(1, 11, 10)), { 1: expected, 2: expected });
});

test("a mismatch within one card is only listed once", () => {
  assert.deepEqual(group(mismatch(1, 10, 12)), {
    1: [{ id: 1, explanation: "Why 1", figures: [a, c] }],
  });
});

test("a card can have several", () => {
  const spots = group(spot(1, { card: 1 }), mismatch(2, 10, 11));
  assert.deepEqual(spots[1].map(({ id }) => id), [1, 2]);
  assert.deepEqual(spots[2].map(({ id }) => id), [2]);
  assert.deepEqual(group(), {});
});
