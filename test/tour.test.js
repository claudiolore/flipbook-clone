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
  const base = { fromId: A, toId: B, model: "veo-lite", durationSeconds: 4, resolution: "720p" };
  assert.match(clipId(base), /^[a-f0-9]{24}$/);
  assert.equal(clipId(base), clipId({ ...base }));
  assert.notEqual(clipId(base), clipId({ ...base, toId: C }));
  assert.notEqual(clipId(base), clipId({ ...base, fromId: C }));
  assert.notEqual(clipId(base), clipId({ ...base, model: "veo-fast" }));
  assert.notEqual(clipId(base), clipId({ ...base, durationSeconds: 8 }));
});

test("clipId cambia con la risoluzione: 720p e 1080p non condividono la cache", () => {
  const base = { fromId: A, toId: B, model: "veo-lite", durationSeconds: 4, resolution: "720p" };
  assert.notEqual(clipId(base), clipId({ ...base, resolution: "1080p" }));
});

test("clipId non è simmetrico: A→B è diverso da B→A", () => {
  const args = { model: "veo-lite", durationSeconds: 4, resolution: "720p" };
  assert.notEqual(clipId({ fromId: A, toId: B, ...args }), clipId({ fromId: B, toId: A, ...args }));
});

test("tourId dipende dalla catena, dal modello, dalla durata e dalla risoluzione", () => {
  const base = { pageIds: [A, B, C], model: "veo-lite", durationSeconds: 4, resolution: "720p" };
  assert.match(tourId(base), /^[a-f0-9]{24}$/);
  assert.equal(tourId(base), tourId({ ...base }));
  assert.notEqual(tourId(base), tourId({ ...base, pageIds: [A, B] }));
  assert.notEqual(tourId(base), tourId({ ...base, durationSeconds: 6 }));
  assert.notEqual(tourId(base), tourId({ ...base, resolution: "1080p" }));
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

import { armJob, createJob, publicJob, runJob } from "../lib/tour.js";

const PAIRS = [
  { fromId: A, toId: B, click: { x: 0.2, y: 0.8 }, style: "illustration" },
  { fromId: B, toId: C, click: { x: 0.7, y: 0.1 }, style: "photo" },
];

test("createJob parte con tutte le clip in attesa", () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  assert.equal(job.status, "pending");
  assert.equal(job.clips.length, 2);
  assert.deepEqual(job.clips.map((c) => c.index), [0, 1]);
  assert.ok(job.clips.every((c) => c.status === "pending" && c.url === null && c.error === null));
  assert.equal(job.clips[1].style, "photo");
});

test("publicJob espone solo ciò che serve al client", () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  const vista = publicJob(job);
  assert.equal(vista.tourId, "t1");
  assert.equal(vista.status, "pending");
  assert.deepEqual(Object.keys(vista.clips[0]).sort(), ["error", "index", "status", "url"]);
});

test("runJob genera le clip in ordine e chiude il job", async () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  const ordine = [];
  await runJob(job, async (clip) => {
    ordine.push(clip.index);
    return `/clips/${clip.index}.mp4`;
  });
  assert.deepEqual(ordine, [0, 1]);
  assert.equal(job.status, "done");
  assert.deepEqual(job.clips.map((c) => c.status), ["ready", "ready"]);
  assert.equal(job.clips[1].url, "/clips/1.mp4");
});

test("runJob si ferma alla prima clip fallita e tiene le precedenti", async () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  await runJob(job, async (clip) => {
    if (clip.index === 1) throw new Error("Veo giù");
    return "/clips/0.mp4";
  });
  assert.equal(job.status, "error");
  assert.deepEqual(job.clips.map((c) => c.status), ["ready", "error"]);
  assert.equal(job.clips[0].url, "/clips/0.mp4");
  assert.equal(job.clips[1].error, "Veo giù");
});

test("runJob salta le clip già pronte", async () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  job.clips[0].status = "ready";
  job.clips[0].url = "/clips/gia-c-e.mp4";
  const generate = [];
  await runJob(job, async (clip) => {
    generate.push(clip.index);
    return "/clips/1.mp4";
  });
  assert.deepEqual(generate, [1]);
  assert.equal(job.clips[0].url, "/clips/gia-c-e.mp4");
});

test("armJob ripulisce le clip fallite senza toccare quelle pronte", () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  job.status = "error";
  job.clips[0].status = "ready";
  job.clips[0].url = "/clips/0.mp4";
  job.clips[1].status = "error";
  job.clips[1].error = "Veo giù";

  armJob(job);

  assert.equal(job.status, "pending");
  assert.equal(job.clips[0].status, "ready");
  assert.equal(job.clips[1].status, "pending");
  assert.equal(job.clips[1].error, null);
});
