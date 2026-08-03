import test from "node:test";
import assert from "node:assert/strict";
import { MODES, resolveMode, styleForMode } from "../lib/modes.js";

test("text only gives the text mode", () => {
  assert.equal(resolveMode({ hasPhoto: false, hasQuery: true, photoAsIs: false }), MODES.TEXT);
});

test("photo only gives photo-subject", () => {
  assert.equal(resolveMode({ hasPhoto: true, hasQuery: false, photoAsIs: false }), MODES.PHOTO_SUBJECT);
});

test("photo plus text gives photo-guided", () => {
  assert.equal(resolveMode({ hasPhoto: true, hasQuery: true, photoAsIs: false }), MODES.PHOTO_GUIDED);
});

test("the photoAsIs flag wins over the presence of text", () => {
  assert.equal(resolveMode({ hasPhoto: true, hasQuery: true, photoAsIs: true }), MODES.PHOTO_AS_IS);
  assert.equal(resolveMode({ hasPhoto: true, hasQuery: false, photoAsIs: true }), MODES.PHOTO_AS_IS);
});

test("photoAsIs without a photo is ignored and it stays text", () => {
  assert.equal(resolveMode({ hasPhoto: false, hasQuery: true, photoAsIs: true }), MODES.TEXT);
});

test("neither photo nor text is an error", () => {
  assert.throws(
    () => resolveMode({ hasPhoto: false, hasQuery: false, photoAsIs: false }),
    /photo to start/,
  );
});

test("only photo-as-is produces the photographic style", () => {
  assert.equal(styleForMode(MODES.PHOTO_AS_IS), "photo");
  assert.equal(styleForMode(MODES.PHOTO_SUBJECT), "illustration");
  assert.equal(styleForMode(MODES.PHOTO_GUIDED), "illustration");
  assert.equal(styleForMode(MODES.TEXT), "illustration");
});
