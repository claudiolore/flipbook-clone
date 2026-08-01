import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { padTo16x9, PAPER } from "../lib/frames.js";

// crea un PNG pieno di un colore, delle dimensioni chieste
async function solid(width, height, color = { r: 10, g: 20, b: 30, alpha: 1 }) {
  return sharp({ create: { width, height, channels: 4, background: color } }).png().toBuffer();
}

async function size(buffer) {
  const meta = await sharp(buffer).metadata();
  return { width: meta.width, height: meta.height };
}

test("PAPER è il beige della carta", () => {
  assert.deepEqual(PAPER, { r: 0xf3, g: 0xea, b: 0xd9, alpha: 1 });
});

test("un'immagine quadrata diventa 16:9 allargandosi ai lati", async () => {
  const out = await padTo16x9(await solid(400, 400));
  const { width, height } = await size(out);
  assert.equal(height, 400, "l'altezza non deve cambiare");
  assert.ok(width > 400, "deve crescere in larghezza");
  assert.ok(Math.abs(width / height - 16 / 9) < 0.01, `proporzione ${width}/${height}`);
});

test("un'immagine verticale diventa 16:9 e resta dentro il cap 1280x720", async () => {
  const out = await padTo16x9(await solid(300, 900));
  const { width, height } = await size(out);
  assert.ok(width <= 1280 && height <= 720, `${width}x${height} supera il cap`);
  assert.ok(Math.abs(width / height - 16 / 9) < 0.01);
});

test("un'immagine più larga di 16:9 cresce in altezza", async () => {
  const out = await padTo16x9(await solid(1000, 200));
  const { width, height } = await size(out);
  assert.equal(width, 1000);
  assert.ok(height > 200);
  assert.ok(Math.abs(width / height - 16 / 9) < 0.01);
});

test("un'immagine già 16:9 ma più grande del cap viene scalata a 1280x720", async () => {
  const out = await padTo16x9(await solid(1600, 900));
  assert.deepEqual(await size(out), { width: 1280, height: 720 });
});

test("una pagina reale di Gemini (1376x768, 0.78% fuori da 16:9) non viene incorniciata, solo scalata al cap", async () => {
  const out = await padTo16x9(await solid(1376, 768));
  const { width, height } = await size(out);
  assert.ok(width <= 1280 && height <= 720, `${width}x${height} supera il cap`);
  assert.ok(Math.abs(width / height - 16 / 9) < 0.02, `proporzione ${width}/${height}`);
});

test("un fotogramma più piccolo del cap non viene mai ingrandito", async () => {
  const out = await padTo16x9(await solid(160, 90));
  assert.deepEqual(await size(out), { width: 160, height: 90 });
});

test("le bande aggiunte sono beige e il contenuto resta al centro", async () => {
  const out = await padTo16x9(await solid(400, 400, { r: 10, g: 20, b: 30, alpha: 1 }));
  const { width } = await size(out);
  const raw = await sharp(out).raw().toBuffer({ resolveWithObject: true });
  const px = (x, y) => {
    const i = (y * raw.info.width + x) * raw.info.channels;
    return { r: raw.data[i], g: raw.data[i + 1], b: raw.data[i + 2] };
  };
  assert.deepEqual(px(1, 200), { r: 0xf3, g: 0xea, b: 0xd9 }, "banda sinistra beige");
  assert.deepEqual(px(width - 2, 200), { r: 0xf3, g: 0xea, b: 0xd9 }, "banda destra beige");
  assert.deepEqual(px(Math.floor(width / 2), 200), { r: 10, g: 20, b: 30 }, "contenuto al centro");
});

test("un buffer illeggibile dà un errore chiaro", async () => {
  await assert.rejects(() => padTo16x9(Buffer.from("non è un'immagine")), /non leggibile/i);
});
