import test from "node:test";
import assert from "node:assert/strict";
import { VERSION, normalize, hash, photoHash, firstPageId, childPageId, isPageId } from "../lib/ids.js";

test("VERSION è v3", () => {
  assert.equal(VERSION, "v3");
});

test("normalize collassa gli spazi e abbassa il case", () => {
  assert.equal(normalize("  L'antica   ROMA "), "l'antica roma");
  assert.equal(normalize(undefined), "");
});

test("hash è deterministico e lungo 24 caratteri esadecimali", () => {
  const a = hash("ciao");
  assert.equal(a, hash("ciao"));
  assert.match(a, /^[a-f0-9]{24}$/);
  assert.notEqual(a, hash("ciaoo"));
});

test("photoHash dipende dai byte del buffer", () => {
  const a = photoHash(Buffer.from([1, 2, 3]));
  assert.equal(a, photoHash(Buffer.from([1, 2, 3])));
  assert.notEqual(a, photoHash(Buffer.from([1, 2, 4])));
  assert.match(a, /^[a-f0-9]{24}$/);
});

test("firstPageId è deterministico sullo stesso input", () => {
  const args = { mode: "photo-guided", photo: "abc123", query: "il motore" };
  assert.equal(firstPageId(args), firstPageId({ ...args }));
});

test("firstPageId distingue le modalità a parità di input", () => {
  assert.notEqual(
    firstPageId({ mode: "photo-subject", photo: "abc123" }),
    firstPageId({ mode: "photo-as-is", photo: "abc123" }),
  );
});

test("firstPageId distingue foto diverse e query diverse", () => {
  assert.notEqual(
    firstPageId({ mode: "photo-subject", photo: "abc123" }),
    firstPageId({ mode: "photo-subject", photo: "def456" }),
  );
  assert.notEqual(
    firstPageId({ mode: "text", query: "roma" }),
    firstPageId({ mode: "text", query: "atene" }),
  );
});

test("firstPageId ignora differenze di case e spazi nella query", () => {
  assert.equal(
    firstPageId({ mode: "text", query: "L'antica  Roma" }),
    firstPageId({ mode: "text", query: "l'antica roma" }),
  );
});

test("childPageId dipende da padre e coordinate arrotondate a 2 decimali", () => {
  assert.equal(childPageId("p", 0.5, 0.25), childPageId("p", 0.501, 0.2499));
  assert.notEqual(childPageId("p", 0.5, 0.25), childPageId("p", 0.6, 0.25));
  assert.notEqual(childPageId("p", 0.5, 0.25), childPageId("q", 0.5, 0.25));
});

test("isPageId accetta solo 24 caratteri esadecimali minuscoli", () => {
  assert.equal(isPageId(hash("qualsiasi cosa")), true);
  assert.equal(isPageId("a".repeat(24)), true);
  assert.equal(isPageId("A".repeat(24)), false, "maiuscole non valide");
  assert.equal(isPageId("a".repeat(23)), false, "troppo corto");
  assert.equal(isPageId("a".repeat(25)), false, "troppo lungo");
  assert.equal(isPageId("g".repeat(24)), false, "non esadecimale");
  assert.equal(isPageId(null), false);
  assert.equal(isPageId(undefined), false);
  assert.equal(isPageId(123), false);
});
