import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  PhotoError,
  MAX_BYTES,
  MAX_EDGE,
  decodePhoto,
  normalizePhoto,
} from "../lib/photo.js";

async function makePng(width, height) {
  return sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 180, b: 140 } },
  })
    .png()
    .toBuffer();
}

test("decodePhoto accetta un PNG valido e ne legge le dimensioni", async () => {
  const png = await makePng(120, 80);
  const out = await decodePhoto({ dataBase64: png.toString("base64"), mimeType: "image/png" });
  assert.equal(out.width, 120);
  assert.equal(out.height, 80);
  assert.ok(Buffer.isBuffer(out.buffer));
});

test("decodePhoto rifiuta un mime non ammesso", async () => {
  const png = await makePng(10, 10);
  await assert.rejects(
    () => decodePhoto({ dataBase64: png.toString("base64"), mimeType: "image/gif" }),
    (err) => err instanceof PhotoError && /PNG, JPEG o WebP/.test(err.message),
  );
});

test("decodePhoto rifiuta un payload che non è un'immagine", async () => {
  const junk = Buffer.from("questo non è un'immagine, è solo testo").toString("base64");
  await assert.rejects(
    () => decodePhoto({ dataBase64: junk, mimeType: "image/png" }),
    (err) => err instanceof PhotoError && /immagine leggibile/.test(err.message),
  );
});

test("decodePhoto rifiuta un buffer oltre il limite", async () => {
  const tooBig = Buffer.alloc(MAX_BYTES + 1, 0x41).toString("base64");
  await assert.rejects(
    () => decodePhoto({ dataBase64: tooBig, mimeType: "image/png" }),
    (err) => err instanceof PhotoError && /troppo grande/.test(err.message),
  );
});

test("decodePhoto rifiuta una stringa vuota", async () => {
  await assert.rejects(
    () => decodePhoto({ dataBase64: "", mimeType: "image/png" }),
    (err) => err instanceof PhotoError,
  );
});

test("normalizePhoto rimpicciolisce il lato lungo a MAX_EDGE e restituisce PNG", async () => {
  const wide = await makePng(3200, 1200);
  const out = await normalizePhoto(wide);
  assert.equal(out.width, MAX_EDGE);
  assert.equal(out.height, 600);
  const meta = await sharp(out.buffer).metadata();
  assert.equal(meta.format, "png");
});

test("normalizePhoto non ingrandisce le immagini piccole", async () => {
  const small = await makePng(300, 200);
  const out = await normalizePhoto(small);
  assert.equal(out.width, 300);
  assert.equal(out.height, 200);
});

test("normalizePhoto conserva l'aspect ratio verticale", async () => {
  const tall = await makePng(1000, 2000);
  const out = await normalizePhoto(tall);
  assert.equal(out.height, MAX_EDGE);
  assert.equal(out.width, 800);
});

test("lib/photo non espone più funzioni che toccano il disco", async () => {
  const photo = await import("../lib/photo.js");
  assert.equal(photo.savePhoto, undefined);
  assert.equal(photo.clearUploads, undefined);
  assert.equal(typeof photo.decodePhoto, "function");
  assert.equal(typeof photo.normalizePhoto, "function");
});
