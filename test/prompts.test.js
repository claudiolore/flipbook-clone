import test from "node:test";
import assert from "node:assert/strict";
import {
  STYLE_DESCRIPTION,
  PHOTO_STYLE_DESCRIPTION,
  firstPagePrompt,
  photoPagePrompt,
  childPagePrompt,
  childPhotoPrompt,
  promptForChild,
} from "../lib/prompts.js";

test("firstPagePrompt include stile e soggetto", () => {
  const p = firstPagePrompt("l'antica Roma");
  assert.ok(p.includes(STYLE_DESCRIPTION));
  assert.ok(p.includes("l'antica Roma"));
});

test("photoPagePrompt senza query non nomina il lettore", () => {
  const p = photoPagePrompt(null);
  assert.ok(p.includes(STYLE_DESCRIPTION));
  assert.ok(!p.includes("The reader asked"));
});

test("photoPagePrompt con query la incorpora", () => {
  const p = photoPagePrompt("come funziona");
  assert.ok(p.includes("The reader asked"));
  assert.ok(p.includes("come funziona"));
});

test("childPagePrompt resta sullo stile illustrato", () => {
  const p = childPagePrompt();
  assert.ok(p.includes(STYLE_DESCRIPTION));
  assert.ok(!p.includes(PHOTO_STYLE_DESCRIPTION));
});

test("childPhotoPrompt usa lo stile fotografico e chiede il 16:9", () => {
  const p = childPhotoPrompt();
  assert.ok(p.includes(PHOTO_STYLE_DESCRIPTION));
  assert.ok(!p.includes(STYLE_DESCRIPTION));
  assert.ok(p.includes("16:9"));
});

test("entrambi i prompt figli vietano il cerchio rosso in output", () => {
  assert.ok(childPagePrompt().includes("Do NOT include the red circle"));
  assert.ok(childPhotoPrompt().includes("Do NOT include the red circle"));
});

test("promptForChild seleziona il prompt in base allo stile", () => {
  assert.equal(promptForChild("photo"), childPhotoPrompt());
  assert.equal(promptForChild("illustration"), childPagePrompt());
  assert.equal(promptForChild(undefined), childPagePrompt());
});
