import test from "node:test";
import assert from "node:assert/strict";
import { VERSION, normalize, hash, photoHash, firstPageId, childPageId, isPageId } from "../lib/ids.js";

test("VERSION is v3", () => {
  assert.equal(VERSION, "v3");
});

test("normalize collapses whitespace and lowers the case", () => {
  assert.equal(normalize("  Ancient   ROME "), "ancient rome");
  assert.equal(normalize(undefined), "");
});

test("hash is deterministic and 24 hex characters long", () => {
  const a = hash("hello");
  assert.equal(a, hash("hello"));
  assert.match(a, /^[a-f0-9]{24}$/);
  assert.notEqual(a, hash("helloo"));
});

test("photoHash depends on the buffer bytes", () => {
  const a = photoHash(Buffer.from([1, 2, 3]));
  assert.equal(a, photoHash(Buffer.from([1, 2, 3])));
  assert.notEqual(a, photoHash(Buffer.from([1, 2, 4])));
  assert.match(a, /^[a-f0-9]{24}$/);
});

test("firstPageId is deterministic on the same input", () => {
  const args = { mode: "photo-guided", photo: "abc123", query: "the engine" };
  assert.equal(firstPageId(args), firstPageId({ ...args }));
});

test("firstPageId tells the modes apart on identical input", () => {
  assert.notEqual(
    firstPageId({ mode: "photo-subject", photo: "abc123" }),
    firstPageId({ mode: "photo-as-is", photo: "abc123" }),
  );
});

test("firstPageId tells different photos and different queries apart", () => {
  assert.notEqual(
    firstPageId({ mode: "photo-subject", photo: "abc123" }),
    firstPageId({ mode: "photo-subject", photo: "def456" }),
  );
  assert.notEqual(
    firstPageId({ mode: "text", query: "rome" }),
    firstPageId({ mode: "text", query: "athens" }),
  );
});

test("firstPageId ignores case and whitespace differences in the query", () => {
  assert.equal(
    firstPageId({ mode: "text", query: "Ancient  Rome" }),
    firstPageId({ mode: "text", query: "ancient rome" }),
  );
});

test("childPageId depends on the parent and on coordinates rounded to 2 decimals", () => {
  assert.equal(childPageId("p", 0.5, 0.25), childPageId("p", 0.501, 0.2499));
  assert.notEqual(childPageId("p", 0.5, 0.25), childPageId("p", 0.6, 0.25));
  assert.notEqual(childPageId("p", 0.5, 0.25), childPageId("q", 0.5, 0.25));
});

test("isPageId accepts only 24 lowercase hex characters", () => {
  assert.equal(isPageId(hash("anything at all")), true);
  assert.equal(isPageId("a".repeat(24)), true);
  assert.equal(isPageId("A".repeat(24)), false, "uppercase is not valid");
  assert.equal(isPageId("a".repeat(23)), false, "too short");
  assert.equal(isPageId("a".repeat(25)), false, "too long");
  assert.equal(isPageId("g".repeat(24)), false, "not hexadecimal");
  assert.equal(isPageId(null), false);
  assert.equal(isPageId(undefined), false);
  assert.equal(isPageId(123), false);
});
