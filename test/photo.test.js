import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {
  PhotoError,
  MAX_BYTES,
  MAX_EDGE,
  decodePhoto,
  normalizePhoto,
  savePhoto,
  clearUploads,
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

test("savePhoto scrive il file una volta sola e restituisce sempre lo stesso id", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photo-test-"));
  try {
    const png = await makePng(40, 40);
    const first = await savePhoto(dir, png);
    assert.match(first.id, /^[a-f0-9]{24}$/);
    assert.equal(first.file, path.join(dir, `${first.id}.png`));

    const before = (await fs.stat(first.file)).mtimeMs;
    const second = await savePhoto(dir, png);
    assert.equal(second.id, first.id);
    assert.equal((await fs.stat(second.file)).mtimeMs, before);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("clearUploads svuota la cartella delle foto caricate", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photo-clear-"));
  try {
    await savePhoto(dir, await makePng(20, 20));
    await savePhoto(dir, await makePng(30, 30));
    assert.equal((await fs.readdir(dir)).length, 2);

    const removed = await clearUploads(dir);

    assert.equal(removed, 2);
    assert.deepEqual(await fs.readdir(dir), []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("clearUploads crea la cartella se non esiste e non lancia", async () => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), "photo-clear-"));
  const dir = path.join(parent, "uploads-mai-esistita");
  try {
    const removed = await clearUploads(dir);
    assert.equal(removed, 0);
    assert.deepEqual(await fs.readdir(dir), []);
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
});

test("clearUploads lascia intatte le sottocartelle e i file non-png", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photo-clear-"));
  try {
    await savePhoto(dir, await makePng(20, 20));
    await fs.mkdir(path.join(dir, "sottocartella"));
    await fs.writeFile(path.join(dir, "note.txt"), "non toccarmi");

    const removed = await clearUploads(dir);

    assert.equal(removed, 1);
    assert.deepEqual((await fs.readdir(dir)).sort(), ["note.txt", "sottocartella"]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
