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

// Il test "bande beige" sopra usa un 400x400 che esce a 711x400: non tocca mai
// il ramo del cap 1280x720, quindi non prova nulla su quel ramo — le
// asserzioni sul cap altrove nel file sono tutte solo dimensionali, e un
// fit:"cover" (che RITAGLIA invece di incorniciare) le supererebbe tutte
// uguale. Questo test passa deliberatamente per il ramo del cap (300x900,
// tanto verticale da superare sia il framing sia il resize) e controlla i
// pixel: se il contenuto venisse ritagliato invece che scalato con le
// bande, la colonna centrale non sarebbe a tutta altezza del colore
// originale, e i bordi non sarebbero beige.
test("un'immagine molto verticale, capata a 1280x720, è incorniciata e non ritagliata", async () => {
  const contentColor = { r: 200, g: 30, b: 40, alpha: 1 };
  const out = await padTo16x9(await solid(300, 900, contentColor));
  const { width, height } = await size(out);
  assert.deepEqual({ width, height }, { width: 1280, height: 720 });

  const raw = await sharp(out).raw().toBuffer({ resolveWithObject: true });
  const px = (x, y) => {
    const i = (y * raw.info.width + x) * raw.info.channels;
    return { r: raw.data[i], g: raw.data[i + 1], b: raw.data[i + 2] };
  };

  // bande beige ai due lati, non un ritaglio del rosso fino al bordo
  assert.deepEqual(px(1, height / 2), { r: 0xf3, g: 0xea, b: 0xd9 }, "banda sinistra beige");
  assert.deepEqual(px(width - 2, height / 2), { r: 0xf3, g: 0xea, b: 0xd9 }, "banda destra beige");

  // la colonna centrale è del colore originale per TUTTA l'altezza: se fosse
  // stato un ritaglio (fit:"cover") sarebbe comunque del colore giusto al
  // centro, ma qui verifichiamo anche cima e fondo per escludere un ritaglio
  // verticale che avrebbe tagliato via le estremità dell'immagine originale
  const cx = Math.floor(width / 2);
  assert.deepEqual(px(cx, 0), { r: 200, g: 30, b: 40 }, "contenuto in cima alla colonna centrale");
  assert.deepEqual(px(cx, height - 1), { r: 200, g: 30, b: 40 }, "contenuto in fondo alla colonna centrale");

  // ~236 colonne di contenuto centrate: 300×900 → framed a 1600×900 (16:9),
  // scalato di 0.8 fino al cap → 300×0.8=240 colonne "ideali", un po' meno
  // per via dell'antialiasing del resize ai bordi del contenuto
  let firstContent = -1;
  let lastContent = -1;
  const midY = Math.floor(height / 2);
  for (let x = 0; x < width; x++) {
    const p = px(x, midY);
    if (p.r === 200 && p.g === 30 && p.b === 40) {
      if (firstContent === -1) firstContent = x;
      lastContent = x;
    }
  }
  const contentWidth = lastContent - firstContent + 1;
  assert.ok(
    Math.abs(contentWidth - 236) <= 6,
    `colonne di contenuto attese ~236, trovate ${contentWidth}`,
  );
});
