import test from "node:test";
import assert from "node:assert/strict";
import { MAX_TOUR_PAGES, TourError, clipId, tourId, validateChain } from "../lib/tour.js";

const A = "a".repeat(24);
const B = "b".repeat(24);
const C = "c".repeat(24);

// pagesMeta as server.js keeps it: id -> { parentId, parentClick, style, ... }
const META = {
  [A]: { parentId: null, parentClick: null, style: "illustration" },
  [B]: { parentId: A, parentClick: { x: 0.2, y: 0.8 }, style: "illustration" },
  [C]: { parentId: B, parentClick: { x: 0.7, y: 0.1 }, style: "photo" },
};

test("clipId is deterministic and sensitive to every input", () => {
  const base = { fromId: A, toId: B, model: "veo-lite", durationSeconds: 4, resolution: "720p" };
  assert.match(clipId(base), /^[a-f0-9]{24}$/);
  assert.equal(clipId(base), clipId({ ...base }));
  assert.notEqual(clipId(base), clipId({ ...base, toId: C }));
  assert.notEqual(clipId(base), clipId({ ...base, fromId: C }));
  assert.notEqual(clipId(base), clipId({ ...base, model: "veo-fast" }));
  assert.notEqual(clipId(base), clipId({ ...base, durationSeconds: 8 }));
});

test("clipId changes with the resolution: 720p and 1080p do not share the cache", () => {
  const base = { fromId: A, toId: B, model: "veo-lite", durationSeconds: 4, resolution: "720p" };
  assert.notEqual(clipId(base), clipId({ ...base, resolution: "1080p" }));
});

test("clipId is not symmetric: A→B differs from B→A", () => {
  const args = { model: "veo-lite", durationSeconds: 4, resolution: "720p" };
  assert.notEqual(clipId({ fromId: A, toId: B, ...args }), clipId({ fromId: B, toId: A, ...args }));
});

test("tourId depends on the chain, the model, the duration and the resolution", () => {
  const base = { pageIds: [A, B, C], model: "veo-lite", durationSeconds: 4, resolution: "720p" };
  assert.match(tourId(base), /^[a-f0-9]{24}$/);
  assert.equal(tourId(base), tourId({ ...base }));
  assert.notEqual(tourId(base), tourId({ ...base, pageIds: [A, B] }));
  assert.notEqual(tourId(base), tourId({ ...base, durationSeconds: 6 }));
  assert.notEqual(tourId(base), tourId({ ...base, resolution: "1080p" }));
});

test("validateChain returns one transition per pair", () => {
  const pairs = validateChain([A, B, C], META);
  assert.equal(pairs.length, 2);
  assert.deepEqual(pairs[0], { fromId: A, toId: B, click: { x: 0.2, y: 0.8 }, style: "illustration" });
  assert.deepEqual(pairs[1], { fromId: B, toId: C, click: { x: 0.7, y: 0.1 }, style: "photo" });
});

test("validateChain refuses a chain that is too short", () => {
  assert.throws(() => validateChain([A], META), TourError);
  assert.throws(() => validateChain([], META), TourError);
  assert.throws(() => validateChain("not an array", META), TourError);
});

test("validateChain refuses more than MAX_TOUR_PAGES pages", () => {
  const many = Array.from({ length: MAX_TOUR_PAGES + 1 }, () => A);
  assert.throws(() => validateChain(many, META), /At most 20/);
});

test("validateChain refuses malformed or unknown ids", () => {
  assert.throws(() => validateChain([A, "short"], META), /Invalid page/);
  assert.throws(() => validateChain([A, "d".repeat(24)], META), /not found/);
});

test("validateChain refuses pages that are not in a chain", () => {
  assert.throws(() => validateChain([A, C], META), /continuous chain/);
  assert.throws(() => validateChain([B, A], META), /continuous chain/);
});

test("validateChain refuses a child without click coordinates", () => {
  const broken = { ...META, [B]: { parentId: A, parentClick: null, style: "illustration" } };
  assert.throws(() => validateChain([A, B], broken), /coordinates/);
});

test("a style other than photo falls back to illustration", () => {
  const odd = { ...META, [B]: { parentId: A, parentClick: { x: 0.5, y: 0.5 }, style: undefined } };
  assert.equal(validateChain([A, B], odd)[0].style, "illustration");
});

import { armJob, createJob, publicJob, runJob } from "../lib/tour.js";

const PAIRS = [
  { fromId: A, toId: B, click: { x: 0.2, y: 0.8 }, style: "illustration" },
  { fromId: B, toId: C, click: { x: 0.7, y: 0.1 }, style: "photo" },
];

test("createJob starts with every clip pending", () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  assert.equal(job.status, "pending");
  assert.equal(job.clips.length, 2);
  assert.deepEqual(job.clips.map((c) => c.index), [0, 1]);
  assert.ok(job.clips.every((c) => c.status === "pending" && c.url === null && c.error === null));
  assert.equal(job.clips[1].style, "photo");
});

test("publicJob exposes only what the client needs", () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  const view = publicJob(job);
  assert.equal(view.tourId, "t1");
  assert.equal(view.status, "pending");
  assert.deepEqual(Object.keys(view.clips[0]).sort(), ["error", "index", "status", "url"]);
});

test("runJob generates the clips in order and closes the job", async () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  const order = [];
  await runJob(job, async (clip) => {
    order.push(clip.index);
    return `/clips/${clip.index}.mp4`;
  });
  assert.deepEqual(order, [0, 1]);
  assert.equal(job.status, "done");
  assert.deepEqual(job.clips.map((c) => c.status), ["ready", "ready"]);
  assert.equal(job.clips[1].url, "/clips/1.mp4");
});

test("runJob stops at the first failed clip and keeps the earlier ones", async () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  await runJob(job, async (clip) => {
    if (clip.index === 1) throw new Error("Veo down");
    return "/clips/0.mp4";
  });
  assert.equal(job.status, "error");
  assert.deepEqual(job.clips.map((c) => c.status), ["ready", "error"]);
  assert.equal(job.clips[0].url, "/clips/0.mp4");
  assert.equal(job.clips[1].error, "Veo down");
});

test("runJob skips the clips already ready", async () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  job.clips[0].status = "ready";
  job.clips[0].url = "/clips/already-there.mp4";
  const generated = [];
  await runJob(job, async (clip) => {
    generated.push(clip.index);
    return "/clips/1.mp4";
  });
  assert.deepEqual(generated, [1]);
  assert.equal(job.clips[0].url, "/clips/already-there.mp4");
});

test("armJob clears the failed clips without touching the ready ones", () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  job.status = "error";
  job.clips[0].status = "ready";
  job.clips[0].url = "/clips/0.mp4";
  job.clips[1].status = "error";
  job.clips[1].error = "Veo down";

  armJob(job);

  assert.equal(job.status, "pending");
  assert.equal(job.clips[0].status, "ready");
  assert.equal(job.clips[1].status, "pending");
  assert.equal(job.clips[1].error, null);
});
