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

test("firstPagePrompt includes the style and the subject", () => {
  const p = firstPagePrompt("ancient Rome");
  assert.ok(p.includes(STYLE_DESCRIPTION));
  assert.ok(p.includes("ancient Rome"));
});

test("photoPagePrompt without a query does not name the reader", () => {
  const p = photoPagePrompt(null);
  assert.ok(p.includes(STYLE_DESCRIPTION));
  assert.ok(!p.includes("The reader asked"));
});

test("photoPagePrompt with a query embeds it", () => {
  const p = photoPagePrompt("how does it work");
  assert.ok(p.includes("The reader asked"));
  assert.ok(p.includes("how does it work"));
});

test("childPagePrompt stays on the illustrated style", () => {
  const p = childPagePrompt();
  assert.ok(p.includes(STYLE_DESCRIPTION));
  assert.ok(!p.includes(PHOTO_STYLE_DESCRIPTION));
});

test("childPhotoPrompt uses the photographic style and asks for 16:9", () => {
  const p = childPhotoPrompt();
  assert.ok(p.includes(PHOTO_STYLE_DESCRIPTION));
  assert.ok(!p.includes(STYLE_DESCRIPTION));
  assert.ok(p.includes("16:9"));
});

test("both child prompts forbid the red circle in the output", () => {
  assert.ok(childPagePrompt().includes("Do NOT include the red circle"));
  assert.ok(childPhotoPrompt().includes("Do NOT include the red circle"));
});

test("promptForChild picks the prompt from the style", () => {
  assert.equal(promptForChild("photo"), childPhotoPrompt());
  assert.equal(promptForChild("illustration"), childPagePrompt());
  assert.equal(promptForChild(undefined), childPagePrompt());
});

import { PROMPT_VERSION, regionLabel, transitionPrompt } from "../lib/prompts.js";

test("PROMPT_VERSION is a non-empty string", () => {
  assert.equal(typeof PROMPT_VERSION, "string");
  assert.ok(PROMPT_VERSION.length > 0);
});

test("regionLabel covers the nine sectors", () => {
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

test("transitionPrompt names the region of the click", () => {
  const p = transitionPrompt("illustration", { x: 0.9, y: 0.9 });
  assert.match(p, /lower right/);
  assert.doesNotMatch(p, /upper left/);
});

test("transitionPrompt uses the right style", () => {
  assert.match(transitionPrompt("illustration", { x: 0.5, y: 0.5 }), /Painting style/);
  assert.match(transitionPrompt("photo", { x: 0.5, y: 0.5 }), /Photographic style/);
});

test("transitionPrompt asks for one silent move with no marker", () => {
  const p = transitionPrompt("illustration", { x: 0.5, y: 0.5 });
  assert.match(p, /no cuts/i);
  assert.match(p, /silent/i);
  assert.match(p, /red circle/i);
});
