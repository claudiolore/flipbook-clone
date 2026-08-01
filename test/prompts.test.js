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

import { PROMPT_VERSION, regionLabel, transitionPrompt } from "../lib/prompts.js";

test("PROMPT_VERSION è una stringa non vuota", () => {
  assert.equal(typeof PROMPT_VERSION, "string");
  assert.ok(PROMPT_VERSION.length > 0);
});

test("regionLabel copre i nove settori", () => {
  assert.equal(regionLabel(0.1, 0.1), "upper left");
  assert.equal(regionLabel(0.5, 0.1), "upper centre");
  assert.equal(regionLabel(0.9, 0.1), "upper right");
  assert.equal(regionLabel(0.1, 0.5), "middle left");
  assert.equal(regionLabel(0.5, 0.5), "dead centre");
  assert.equal(regionLabel(0.9, 0.5), "middle right");
  assert.equal(regionLabel(0.1, 0.9), "lower left");
  assert.equal(regionLabel(0.5, 0.9), "lower centre");
  assert.equal(regionLabel(0.9, 0.9), "lower right");
});

test("transitionPrompt nomina la regione del click", () => {
  const p = transitionPrompt("illustration", { x: 0.9, y: 0.9 });
  assert.match(p, /lower right/);
  assert.doesNotMatch(p, /upper left/);
});

test("transitionPrompt usa lo stile giusto", () => {
  assert.match(transitionPrompt("illustration", { x: 0.5, y: 0.5 }), /Painting style/);
  assert.match(transitionPrompt("photo", { x: 0.5, y: 0.5 }), /Photographic style/);
});

test("transitionPrompt chiede un movimento unico, silenzioso e senza marker", () => {
  const p = transitionPrompt("illustration", { x: 0.5, y: 0.5 });
  assert.match(p, /no cuts/i);
  assert.match(p, /silent/i);
  assert.match(p, /red circle/i);
});
