import assert from "node:assert/strict";
import { test } from "node:test";
import { cardNote, figureNote, freeSpot, noteBox, noteSource } from "./note.ts";

const figure = { id: 10, slide: 9, label: "Response rate", value: "62%", confirmed: true };
const card = { id: 1, slide: 7, title: "People replied", explanation: "Why", figures: [figure] };

test("a card becomes its title and slide, linked to its source", () => {
  const box = noteBox(cardNote(card));
  assert.equal(box.label.text, "People replied\nSlide 7");
  assert.equal(box.link, "Slide 7");
  assert.deepEqual(box.customData, { card: 1, slide: 7 });
  assert.deepEqual(box.label.customData, box.customData);
});

test("a figure keeps its own slide, not its card's", () => {
  const box = noteBox(figureNote(card, figure));
  assert.equal(box.label.text, "62%\nResponse rate\nSlide 9");
  assert.equal(box.link, "Slide 9");
  assert.deepEqual(box.customData, { card: 1, slide: 9 });
});

test("a note's link leads back to its source", () => {
  assert.deepEqual(noteSource(noteBox(figureNote(card, figure))), { card: 1, slide: 9 });
});

test("other links are left alone", () => {
  const customData = { card: 1, slide: 7 };
  assert.equal(noteSource({ link: "https://example.com", customData }), null);
  assert.equal(noteSource({ link: null, customData }), null);
  assert.equal(noteSource({ link: "Slide 7" }), null);
  assert.equal(noteSource({ link: "Slide 7", customData: { slide: 7 } }), null);
  assert.equal(noteSource({ link: "Slide 7", customData: { card: "1", slide: 7 } }), null);
});

test("an added note goes below the ones in its way", () => {
  const size = { width: 240, height: 80 };
  const note = { x: 0, y: 0, ...size };
  assert.deepEqual(freeSpot(note, []), { x: 0, y: 0 });
  assert.deepEqual(freeSpot(note, [{ x: 240, y: 0, ...size }]), { x: 0, y: 0 });
  const taken = [{ x: 10, y: 100, ...size }, { x: 0, y: 5, ...size }];
  assert.deepEqual(freeSpot(note, taken), { x: 0, y: 196 });
});
