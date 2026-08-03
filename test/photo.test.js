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

test("decodePhoto accepts a valid PNG and reads its dimensions", async () => {
  const png = await makePng(120, 80);
  const out = await decodePhoto({ dataBase64: png.toString("base64"), mimeType: "image/png" });
  assert.equal(out.width, 120);
  assert.equal(out.height, 80);
  assert.ok(Buffer.isBuffer(out.buffer));
});

test("decodePhoto refuses a mime type that is not allowed", async () => {
  const png = await makePng(10, 10);
  await assert.rejects(
    () => decodePhoto({ dataBase64: png.toString("base64"), mimeType: "image/gif" }),
    (err) => err instanceof PhotoError && /PNG, JPEG or WebP/.test(err.message),
  );
});

test("decodePhoto refuses a payload that is not an image", async () => {
  const junk = Buffer.from("this is not an image, it is only text").toString("base64");
  await assert.rejects(
    () => decodePhoto({ dataBase64: junk, mimeType: "image/png" }),
    (err) => err instanceof PhotoError && /readable image/.test(err.message),
  );
});

test("decodePhoto refuses a buffer past the limit", async () => {
  const tooBig = Buffer.alloc(MAX_BYTES + 1, 0x41).toString("base64");
  await assert.rejects(
    () => decodePhoto({ dataBase64: tooBig, mimeType: "image/png" }),
    (err) => err instanceof PhotoError && /too large/.test(err.message),
  );
});

test("decodePhoto refuses an empty string", async () => {
  await assert.rejects(
    () => decodePhoto({ dataBase64: "", mimeType: "image/png" }),
    (err) => err instanceof PhotoError,
  );
});

test("normalizePhoto shrinks the long edge to MAX_EDGE and returns a PNG", async () => {
  const wide = await makePng(3200, 1200);
  const out = await normalizePhoto(wide);
  assert.equal(out.width, MAX_EDGE);
  assert.equal(out.height, 600);
  const meta = await sharp(out.buffer).metadata();
  assert.equal(meta.format, "png");
});

test("normalizePhoto does not enlarge small images", async () => {
  const small = await makePng(300, 200);
  const out = await normalizePhoto(small);
  assert.equal(out.width, 300);
  assert.equal(out.height, 200);
});

test("normalizePhoto keeps a portrait aspect ratio", async () => {
  const tall = await makePng(1000, 2000);
  const out = await normalizePhoto(tall);
  assert.equal(out.height, MAX_EDGE);
  assert.equal(out.width, 800);
});

test("lib/photo no longer exposes functions that touch the disk", async () => {
  const photo = await import("../lib/photo.js");
  assert.equal(photo.savePhoto, undefined);
  assert.equal(photo.clearUploads, undefined);
  assert.equal(typeof photo.decodePhoto, "function");
  assert.equal(typeof photo.normalizePhoto, "function");
});
