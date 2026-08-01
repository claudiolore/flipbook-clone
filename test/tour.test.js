import test from "node:test";
import assert from "node:assert/strict";
import { MAX_TOUR_PAGES, TourError, clipId, tourId, validateChain } from "../lib/tour.js";

const A = "a".repeat(24);
const B = "b".repeat(24);
const C = "c".repeat(24);

// pagesMeta come lo tiene server.js: id -> { parentId, parentClick, style, ... }
const META = {
  [A]: { parentId: null, parentClick: null, style: "illustration" },
  [B]: { parentId: A, parentClick: { x: 0.2, y: 0.8 }, style: "illustration" },
  [C]: { parentId: B, parentClick: { x: 0.7, y: 0.1 }, style: "photo" },
};

test("clipId è deterministico e sensibile a ogni input", () => {
  const base = { fromId: A, toId: B, model: "veo-lite", durationSeconds: 4 };
  assert.match(clipId(base), /^[a-f0-9]{24}$/);
  assert.equal(clipId(base), clipId({ ...base }));
  assert.notEqual(clipId(base), clipId({ ...base, toId: C }));
  assert.notEqual(clipId(base), clipId({ ...base, fromId: C }));
  assert.notEqual(clipId(base), clipId({ ...base, model: "veo-fast" }));
  assert.notEqual(clipId(base), clipId({ ...base, durationSeconds: 8 }));
});

test("clipId non è simmetrico: A→B è diverso da B→A", () => {
  const args = { model: "veo-lite", durationSeconds: 4 };
  assert.notEqual(clipId({ fromId: A, toId: B, ...args }), clipId({ fromId: B, toId: A, ...args }));
});

test("tourId dipende dalla catena, dal modello e dalla durata", () => {
  const base = { pageIds: [A, B, C], model: "veo-lite", durationSeconds: 4 };
  assert.match(tourId(base), /^[a-f0-9]{24}$/);
  assert.equal(tourId(base), tourId({ ...base }));
  assert.notEqual(tourId(base), tourId({ ...base, pageIds: [A, B] }));
  assert.notEqual(tourId(base), tourId({ ...base, durationSeconds: 6 }));
});

test("validateChain restituisce una transizione per coppia", () => {
  const pairs = validateChain([A, B, C], META);
  assert.equal(pairs.length, 2);
  assert.deepEqual(pairs[0], { fromId: A, toId: B, click: { x: 0.2, y: 0.8 }, style: "illustration" });
  assert.deepEqual(pairs[1], { fromId: B, toId: C, click: { x: 0.7, y: 0.1 }, style: "photo" });
});

test("validateChain rifiuta una catena troppo corta", () => {
  assert.throws(() => validateChain([A], META), TourError);
  assert.throws(() => validateChain([], META), TourError);
  assert.throws(() => validateChain("non un array", META), TourError);
});

test("validateChain rifiuta più di MAX_TOUR_PAGES pagine", () => {
  const many = Array.from({ length: MAX_TOUR_PAGES + 1 }, () => A);
  assert.throws(() => validateChain(many, META), /Massimo 20/);
});

test("validateChain rifiuta id malformati o sconosciuti", () => {
  assert.throws(() => validateChain([A, "corto"], META), /non valido/);
  assert.throws(() => validateChain([A, "d".repeat(24)], META), /non trovata/);
});

test("validateChain rifiuta pagine che non sono in catena", () => {
  assert.throws(() => validateChain([A, C], META), /catena continua/);
  assert.throws(() => validateChain([B, A], META), /catena continua/);
});

test("validateChain rifiuta un figlio senza coordinate del click", () => {
  const rotto = { ...META, [B]: { parentId: A, parentClick: null, style: "illustration" } };
  assert.throws(() => validateChain([A, B], rotto), /coordinate/);
});

test("uno stile diverso da photo ricade su illustration", () => {
  const strano = { ...META, [B]: { parentId: A, parentClick: { x: 0.5, y: 0.5 }, style: undefined } };
  assert.equal(validateChain([A, B], strano)[0].style, "illustration");
});
