import test from "node:test";
import assert from "node:assert/strict";
import { MemoryStore } from "../lib/store.js";

const buf = (n) => Buffer.alloc(n, 1);

test("put e get restituiscono il buffer e il content type", () => {
  const store = new MemoryStore({ capBytes: 100 });
  store.put("a", { buffer: buf(10), contentType: "image/png" });
  const entry = store.get("a");
  assert.equal(entry.contentType, "image/png");
  assert.equal(entry.buffer.length, 10);
  assert.equal(store.has("a"), true);
  assert.equal(store.get("mai-visto"), undefined);
});

test("stats conta voci e byte", () => {
  const store = new MemoryStore({ capBytes: 100 });
  store.put("a", { buffer: buf(10), contentType: "image/png" });
  store.put("b", { buffer: buf(20), contentType: "video/mp4" });
  assert.deepEqual(store.stats(), { entries: 2, bytes: 30, capBytes: 100 });
});

test("riscrivere lo stesso id non conta due volte i byte", () => {
  const store = new MemoryStore({ capBytes: 100 });
  store.put("a", { buffer: buf(10), contentType: "image/png" });
  store.put("a", { buffer: buf(30), contentType: "image/png" });
  assert.equal(store.stats().entries, 1);
  assert.equal(store.stats().bytes, 30);
});

test("l'eviction toglie le voci meno recentemente usate finché si rientra nel cap", () => {
  const store = new MemoryStore({ capBytes: 30 });
  store.put("a", { buffer: buf(10), contentType: "image/png" });
  store.put("b", { buffer: buf(10), contentType: "image/png" });
  store.put("c", { buffer: buf(10), contentType: "image/png" });
  store.put("d", { buffer: buf(10), contentType: "image/png" });
  assert.equal(store.has("a"), false);
  assert.equal(store.has("d"), true);
  assert.equal(store.stats().bytes, 30);
});

test("get sposta la voce in coda: la usata di recente sopravvive all'eviction", () => {
  const store = new MemoryStore({ capBytes: 30 });
  store.put("a", { buffer: buf(10), contentType: "image/png" });
  store.put("b", { buffer: buf(10), contentType: "image/png" });
  store.put("c", { buffer: buf(10), contentType: "image/png" });
  store.get("a"); // "a" torna la più recente, tocca a "b" uscire
  store.put("d", { buffer: buf(10), contentType: "image/png" });
  assert.equal(store.has("a"), true);
  assert.equal(store.has("b"), false);
});

test("wasEvicted distingue lo sfrattato dal mai visto", () => {
  const store = new MemoryStore({ capBytes: 10 });
  store.put("a", { buffer: buf(10), contentType: "image/png" });
  store.put("b", { buffer: buf(10), contentType: "image/png" });
  assert.equal(store.wasEvicted("a"), true);
  assert.equal(store.wasEvicted("b"), false);
  assert.equal(store.wasEvicted("mai-visto"), false);
});

test("un buffer più grande dell'intero cap è un errore, non un loop di eviction", () => {
  const store = new MemoryStore({ capBytes: 10 });
  assert.throws(
    () => store.put("enorme", { buffer: buf(11), contentType: "image/png" }),
    /cap/,
  );
  assert.equal(store.stats().entries, 0);
});
