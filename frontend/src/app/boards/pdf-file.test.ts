import assert from "node:assert/strict";
import { test } from "node:test";
import { pdfProblem } from "./pdf-file.ts";

const file = { name: "Deck.pdf", type: "application/pdf", size: 1000 };

test("a PDF is accepted, up to exactly 10 MB", () => {
  assert.equal(pdfProblem(file), null);
  assert.equal(pdfProblem({ ...file, size: 10 * 1024 * 1024 }), null);
});

test("either the type or the name is enough", () => {
  assert.equal(pdfProblem({ ...file, name: "DECK.PDF", type: "" }), null);
  assert.equal(pdfProblem({ ...file, name: "deck" }), null);
});

test("other files, empty files and large files are refused", () => {
  assert.match(pdfProblem({ ...file, name: "deck.pptx", type: "" })!, /isn’t a PDF/);
  assert.match(pdfProblem({ ...file, size: 0 })!, /empty/);
  assert.match(pdfProblem({ ...file, size: 10 * 1024 * 1024 + 1 })!, /over 10 MB/);
});
