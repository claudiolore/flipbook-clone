import test from "node:test";
import assert from "node:assert/strict";
import { MODES, resolveMode, styleForMode } from "../lib/modes.js";

test("solo testo dà la modalità text", () => {
  assert.equal(resolveMode({ hasPhoto: false, hasQuery: true, photoAsIs: false }), MODES.TEXT);
});

test("solo foto dà photo-subject", () => {
  assert.equal(resolveMode({ hasPhoto: true, hasQuery: false, photoAsIs: false }), MODES.PHOTO_SUBJECT);
});

test("foto più testo dà photo-guided", () => {
  assert.equal(resolveMode({ hasPhoto: true, hasQuery: true, photoAsIs: false }), MODES.PHOTO_GUIDED);
});

test("il flag photoAsIs vince sulla presenza del testo", () => {
  assert.equal(resolveMode({ hasPhoto: true, hasQuery: true, photoAsIs: true }), MODES.PHOTO_AS_IS);
  assert.equal(resolveMode({ hasPhoto: true, hasQuery: false, photoAsIs: true }), MODES.PHOTO_AS_IS);
});

test("photoAsIs senza foto viene ignorato e resta text", () => {
  assert.equal(resolveMode({ hasPhoto: false, hasQuery: true, photoAsIs: true }), MODES.TEXT);
});

test("né foto né testo è un errore", () => {
  assert.throws(
    () => resolveMode({ hasPhoto: false, hasQuery: false, photoAsIs: false }),
    /testo o una foto/,
  );
});

test("solo photo-as-is produce lo stile fotografico", () => {
  assert.equal(styleForMode(MODES.PHOTO_AS_IS), "photo");
  assert.equal(styleForMode(MODES.PHOTO_SUBJECT), "illustration");
  assert.equal(styleForMode(MODES.PHOTO_GUIDED), "illustration");
  assert.equal(styleForMode(MODES.TEXT), "illustration");
});
