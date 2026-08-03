import test from "node:test";
import assert from "node:assert/strict";
import { MemoryStore } from "../lib/store.js";

const buf = (n) => Buffer.alloc(n, 1);

test("put and get return the buffer and the content type", () => {
  const store = new MemoryStore({ capBytes: 100 });
  store.put("a", { buffer: buf(10), contentType: "image/png" });
  const entry = store.get("a");
  assert.equal(entry.contentType, "image/png");
  assert.equal(entry.buffer.length, 10);
  assert.equal(store.has("a"), true);
  assert.equal(store.get("never-seen"), undefined);
});

test("stats counts entries and bytes", () => {
  const store = new MemoryStore({ capBytes: 100 });
  store.put("a", { buffer: buf(10), contentType: "image/png" });
  store.put("b", { buffer: buf(20), contentType: "video/mp4" });
  assert.deepEqual(store.stats(), { entries: 2, bytes: 30, capBytes: 100 });
});

test("rewriting the same id does not count the bytes twice", () => {
  const store = new MemoryStore({ capBytes: 100 });
  store.put("a", { buffer: buf(10), contentType: "image/png" });
  store.put("a", { buffer: buf(30), contentType: "image/png" });
  assert.equal(store.stats().entries, 1);
  assert.equal(store.stats().bytes, 30);
});

test("eviction drops the least recently used entries until the cap fits again", () => {
  const store = new MemoryStore({ capBytes: 30 });
  store.put("a", { buffer: buf(10), contentType: "image/png" });
  store.put("b", { buffer: buf(10), contentType: "image/png" });
  store.put("c", { buffer: buf(10), contentType: "image/png" });
  store.put("d", { buffer: buf(10), contentType: "image/png" });
  assert.equal(store.has("a"), false);
  assert.equal(store.has("d"), true);
  assert.equal(store.stats().bytes, 30);
});

test("get moves the entry to the back: the recently used one survives eviction", () => {
  const store = new MemoryStore({ capBytes: 30 });
  store.put("a", { buffer: buf(10), contentType: "image/png" });
  store.put("b", { buffer: buf(10), contentType: "image/png" });
  store.put("c", { buffer: buf(10), contentType: "image/png" });
  store.get("a"); // "a" becomes the most recent, so "b" is next to go
  store.put("d", { buffer: buf(10), contentType: "image/png" });
  assert.equal(store.has("a"), true);
  assert.equal(store.has("b"), false);
});

test("wasEvicted tells the evicted apart from the never seen", () => {
  const store = new MemoryStore({ capBytes: 10 });
  store.put("a", { buffer: buf(10), contentType: "image/png" });
  store.put("b", { buffer: buf(10), contentType: "image/png" });
  assert.equal(store.wasEvicted("a"), true);
  assert.equal(store.wasEvicted("b"), false);
  assert.equal(store.wasEvicted("never-seen"), false);
});

test("a buffer bigger than the whole cap is an error, not an eviction loop", () => {
  const store = new MemoryStore({ capBytes: 10 });
  assert.throws(
    () => store.put("huge", { buffer: buf(11), contentType: "image/png" }),
    /cap/,
  );
  assert.equal(store.stats().entries, 0);
});
