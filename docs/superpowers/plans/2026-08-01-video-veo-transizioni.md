# Video del percorso con Veo 3.1 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** trasformare la catena di pagine visitate in un video, generando una clip Veo 3.1 per ogni transizione padre → figlio (pagina di partenza come primo fotogramma, pagina di arrivo come ultimo).

**Architecture:** un job lato server genera le clip una alla volta dentro la coda `serialize()` già esistente; il client fa polling e riproduce le clip in fila con due elementi `<video>` alternati. Le clip sono content-addressed su disco in `public/clips/`, quindi rigenerare lo stesso tour non costa nulla. Nessun ffmpeg, nessun MP4 concatenato.

**Tech Stack:** Node 18+ ESM, Express 4, sharp, `node --test`. Nessuna dipendenza npm nuova.

**Spec:** `docs/superpowers/specs/2026-08-01-video-veo-transizioni-design.md`

## Global Constraints

- Node.js 18 o superiore, moduli ESM (`"type": "module"`), `import` mai `require`.
- **Nessuna dipendenza npm nuova.** Solo `express`, `dotenv`, `sharp`, già presenti.
- I test girano con `npm test` (`node --test "test/*.test.js"`) e **non fanno chiamate di rete**: `fetch` e `sleep` si passano come parametri iniettabili.
- Testo rivolto all'utente in italiano; prompt per il modello in inglese; commenti nel codice in italiano, come nel resto del progetto.
- Default: modello `veo-3.1-lite-generate-preview`, `durationSeconds` 4, `resolution` `720p`, `aspectRatio` `16:9`, audio mai riprodotto (`muted` nel player).
- Endpoint Veo: `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:predictLongRunning`, autenticazione con header `x-goog-api-key`.
- Massimo 20 pagine per tour.
- Le pagine vengono portate a 16:9 con **padding** colore `#f3ead9` — mai crop.
- Il primo fotogramma **non** porta il cerchio rosso: la posizione del click diventa testo nel prompt.
- Un commit per task, messaggio in inglese in stile Conventional Commits, come i commit già presenti.

---

### Task 1: `lib/frames.js` — padding a 16:9

**Files:**
- Create: `lib/frames.js`
- Test: `test/frames.test.js`

**Interfaces:**
- Consumes: niente (solo `sharp`).
- Produces: `PAPER` (oggetto colore sharp), `padTo16x9(buffer: Buffer): Promise<Buffer>` — restituisce sempre un PNG con proporzioni 16:9.

- [ ] **Step 1: Write the failing test**

Create `test/frames.test.js`:

```js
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

test("un'immagine verticale diventa 16:9 allargandosi ai lati", async () => {
  const out = await padTo16x9(await solid(300, 900));
  const { width, height } = await size(out);
  assert.equal(height, 900);
  assert.ok(Math.abs(width / height - 16 / 9) < 0.01);
});

test("un'immagine più larga di 16:9 cresce in altezza", async () => {
  const out = await padTo16x9(await solid(1000, 200));
  const { width, height } = await size(out);
  assert.equal(width, 1000);
  assert.ok(height > 200);
  assert.ok(Math.abs(width / height - 16 / 9) < 0.01);
});

test("un'immagine già 16:9 mantiene le sue dimensioni", async () => {
  const out = await padTo16x9(await solid(1600, 900));
  assert.deepEqual(await size(out), { width: 1600, height: 900 });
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `Cannot find module '.../lib/frames.js'`

- [ ] **Step 3: Write minimal implementation**

Create `lib/frames.js`:

```js
import sharp from "sharp";

// Il beige della carta: è la variabile --paper di public/style.css.
export const PAPER = { r: 0xf3, g: 0xea, b: 0xd9, alpha: 1 };

const TARGET_AR = 16 / 9;

// Veo accetta solo 16:9 o 9:16, ma una pagina "foto così com'è" può avere
// qualsiasi proporzione: la incorniciamo su fondo carta invece di tagliarla.
export async function padTo16x9(buffer) {
  let meta;
  try {
    meta = await sharp(buffer).metadata();
  } catch {
    throw new Error("Fotogramma non leggibile.");
  }
  const width = meta.width;
  const height = meta.height;
  if (!width || !height) {
    throw new Error("Fotogramma non leggibile.");
  }

  const ratio = width / height;
  if (Math.abs(ratio - TARGET_AR) < 0.005) {
    return sharp(buffer).png().toBuffer();
  }

  const targetWidth = ratio > TARGET_AR ? width : Math.round(height * TARGET_AR);
  const targetHeight = ratio > TARGET_AR ? Math.round(width / TARGET_AR) : height;
  const left = Math.floor((targetWidth - width) / 2);
  const top = Math.floor((targetHeight - height) / 2);

  return sharp(buffer)
    .extend({
      top,
      bottom: targetHeight - height - top,
      left,
      right: targetWidth - width - left,
      background: PAPER,
    })
    .png()
    .toBuffer();
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: PASS, tutti i test del progetto compresi quelli già esistenti.

- [ ] **Step 5: Commit**

```bash
git add lib/frames.js test/frames.test.js
git commit -m "feat: pad frames to 16:9 on paper beige for Veo"
```

---

### Task 2: `lib/prompts.js` — prompt di transizione

**Files:**
- Modify: `lib/prompts.js` (aggiunte in coda, nulla di esistente cambia)
- Test: `test/prompts.test.js` (aggiunte in coda)

**Interfaces:**
- Consumes: `STYLE_DESCRIPTION`, `PHOTO_STYLE_DESCRIPTION` dallo stesso file.
- Produces:
  - `PROMPT_VERSION: string` — costante `"t1"`, entra negli id delle clip: cambiarla invalida la cache.
  - `regionLabel(x: number, y: number): string` — coordinate normalizzate → `"upper left"`, `"dead centre"`, …
  - `transitionPrompt(style: "illustration" | "photo", click: {x: number, y: number}): string`

- [ ] **Step 1: Write the failing test**

Append to `test/prompts.test.js`:

```js
import { PROMPT_VERSION, regionLabel, transitionPrompt } from "../lib/prompts.js";

test("PROMPT_VERSION è una stringa non vuota", () => {
  assert.equal(typeof PROMPT_VERSION, "string");
  assert.ok(PROMPT_VERSION.length > 0);
});

test("regionLabel copre i nove settori", () => {
  assert.equal(regionLabel(0.1, 0.1), "upper left");
  assert.equal(regionLabel(0.5, 0.1), "upper centre");
  assert.equal(regionLabel(0.9, 0.1), "upper right");
  assert.equal(regionLabel(0.1, 0.5), "middle left");
  assert.equal(regionLabel(0.5, 0.5), "dead centre");
  assert.equal(regionLabel(0.9, 0.5), "middle right");
  assert.equal(regionLabel(0.1, 0.9), "lower left");
  assert.equal(regionLabel(0.5, 0.9), "lower centre");
  assert.equal(regionLabel(0.9, 0.9), "lower right");
});

test("transitionPrompt nomina la regione del click", () => {
  const p = transitionPrompt("illustration", { x: 0.9, y: 0.9 });
  assert.match(p, /lower right/);
  assert.doesNotMatch(p, /upper left/);
});

test("transitionPrompt usa lo stile giusto", () => {
  assert.match(transitionPrompt("illustration", { x: 0.5, y: 0.5 }), /Painting style/);
  assert.match(transitionPrompt("photo", { x: 0.5, y: 0.5 }), /Photographic style/);
});

test("transitionPrompt chiede un movimento unico, silenzioso e senza marker", () => {
  const p = transitionPrompt("illustration", { x: 0.5, y: 0.5 });
  assert.match(p, /no cuts/i);
  assert.match(p, /silent/i);
  assert.match(p, /red circle/i);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `SyntaxError: The requested module '../lib/prompts.js' does not provide an export named 'PROMPT_VERSION'`

- [ ] **Step 3: Write minimal implementation**

Append to `lib/prompts.js`:

```js
// --- Video: transizione animata fra due pagine (Veo 3.1) ---

// Entra negli id delle clip: cambiarla invalida la cache dei video su disco.
export const PROMPT_VERSION = "t1";

export function regionLabel(x, y) {
  const col = x < 1 / 3 ? "left" : x < 2 / 3 ? "centre" : "right";
  const row = y < 1 / 3 ? "upper" : y < 2 / 3 ? "middle" : "lower";
  if (row === "middle" && col === "centre") return "dead centre";
  return `${row} ${col}`;
}

export function transitionPrompt(style, click) {
  const look = style === "photo" ? PHOTO_STYLE_DESCRIPTION : STYLE_DESCRIPTION;
  const where = regionLabel(click.x, click.y);

  return `${look}

Animate one single continuous camera move between the two supplied frames.
The first frame is exactly where the shot starts; the last frame is exactly
where it must end. Push the camera slowly and steadily toward the ${where}
area of the first frame, so that detail grows until it fills the frame and
settles into the final image.

Hard requirements:
- One unbroken move: no cuts, no dissolves, no flashes, no shake, no rewind
- Nothing enters or leaves the scene: no new characters, objects, captions
  or titles beyond what the two frames already show
- Keep the palette, the line quality and the lighting of the supplied frames
- No red circle, no cursor, no pointer, no highlight of any kind
- Completely silent: no music, no speech, no sound effects, no ambience`;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/prompts.js test/prompts.test.js
git commit -m "feat: add transition prompt for page-to-page video"
```

---

### Task 3: `lib/tour.js` — id delle clip e validazione della catena

**Files:**
- Create: `lib/tour.js`
- Test: `test/tour.test.js`

**Interfaces:**
- Consumes: `hash()` da `lib/ids.js`, `PROMPT_VERSION` da `lib/prompts.js`.
- Produces:
  - `MAX_TOUR_PAGES = 20`
  - `class TourError extends Error` (`name === "TourError"`) — il server la mappa su 400.
  - `clipId({ fromId, toId, model, durationSeconds }): string` — 24 caratteri esadecimali.
  - `tourId({ pageIds, model, durationSeconds }): string` — 24 caratteri esadecimali.
  - `validateChain(pageIds, pagesMeta): Array<{ fromId, toId, click: {x, y}, style: "illustration" | "photo" }>` — una voce per transizione, oppure lancia `TourError`.

- [ ] **Step 1: Write the failing test**

Create `test/tour.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_TOUR_PAGES, TourError, clipId, tourId, validateChain } from "../lib/tour.js";

const A = "a".repeat(24);
const B = "b".repeat(24);
const C = "c".repeat(24);

// pagesMeta come lo tiene server.js: id -> { parentId, parentClick, style, ... }
const META = {
  [A]: { parentId: null, parentClick: null, style: "illustration" },
  [B]: { parentId: A, parentClick: { x: 0.2, y: 0.8 }, style: "illustration" },
  [C]: { parentId: B, parentClick: { x: 0.7, y: 0.1 }, style: "photo" },
};

test("clipId è deterministico e sensibile a ogni input", () => {
  const base = { fromId: A, toId: B, model: "veo-lite", durationSeconds: 4 };
  assert.match(clipId(base), /^[a-f0-9]{24}$/);
  assert.equal(clipId(base), clipId({ ...base }));
  assert.notEqual(clipId(base), clipId({ ...base, toId: C }));
  assert.notEqual(clipId(base), clipId({ ...base, fromId: C }));
  assert.notEqual(clipId(base), clipId({ ...base, model: "veo-fast" }));
  assert.notEqual(clipId(base), clipId({ ...base, durationSeconds: 8 }));
});

test("clipId non è simmetrico: A→B è diverso da B→A", () => {
  const args = { model: "veo-lite", durationSeconds: 4 };
  assert.notEqual(clipId({ fromId: A, toId: B, ...args }), clipId({ fromId: B, toId: A, ...args }));
});

test("tourId dipende dalla catena, dal modello e dalla durata", () => {
  const base = { pageIds: [A, B, C], model: "veo-lite", durationSeconds: 4 };
  assert.match(tourId(base), /^[a-f0-9]{24}$/);
  assert.equal(tourId(base), tourId({ ...base }));
  assert.notEqual(tourId(base), tourId({ ...base, pageIds: [A, B] }));
  assert.notEqual(tourId(base), tourId({ ...base, durationSeconds: 6 }));
});

test("validateChain restituisce una transizione per coppia", () => {
  const pairs = validateChain([A, B, C], META);
  assert.equal(pairs.length, 2);
  assert.deepEqual(pairs[0], { fromId: A, toId: B, click: { x: 0.2, y: 0.8 }, style: "illustration" });
  assert.deepEqual(pairs[1], { fromId: B, toId: C, click: { x: 0.7, y: 0.1 }, style: "photo" });
});

test("validateChain rifiuta una catena troppo corta", () => {
  assert.throws(() => validateChain([A], META), TourError);
  assert.throws(() => validateChain([], META), TourError);
  assert.throws(() => validateChain("non un array", META), TourError);
});

test("validateChain rifiuta più di MAX_TOUR_PAGES pagine", () => {
  const many = Array.from({ length: MAX_TOUR_PAGES + 1 }, () => A);
  assert.throws(() => validateChain(many, META), /Massimo 20/);
});

test("validateChain rifiuta id malformati o sconosciuti", () => {
  assert.throws(() => validateChain([A, "corto"], META), /non valido/);
  assert.throws(() => validateChain([A, "d".repeat(24)], META), /non trovata/);
});

test("validateChain rifiuta pagine che non sono in catena", () => {
  assert.throws(() => validateChain([A, C], META), /catena continua/);
  assert.throws(() => validateChain([B, A], META), /catena continua/);
});

test("validateChain rifiuta un figlio senza coordinate del click", () => {
  const rotto = { ...META, [B]: { parentId: A, parentClick: null, style: "illustration" } };
  assert.throws(() => validateChain([A, B], rotto), /coordinate/);
});

test("uno stile diverso da photo ricade su illustration", () => {
  const strano = { ...META, [B]: { parentId: A, parentClick: { x: 0.5, y: 0.5 }, style: undefined } };
  assert.equal(validateChain([A, B], strano)[0].style, "illustration");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `Cannot find module '.../lib/tour.js'`

- [ ] **Step 3: Write minimal implementation**

Create `lib/tour.js`:

```js
import { hash } from "./ids.js";
import { PROMPT_VERSION } from "./prompts.js";

export const MAX_TOUR_PAGES = 20;

const ID_RE = /^[a-f0-9]{24}$/;

export class TourError extends Error {
  constructor(message) {
    super(message);
    this.name = "TourError";
  }
}

export function clipId({ fromId, toId, model, durationSeconds }) {
  return hash(`clip${PROMPT_VERSION}|${fromId}|${toId}|${model}|${durationSeconds}`);
}

export function tourId({ pageIds, model, durationSeconds }) {
  return hash(`tour${PROMPT_VERSION}|${pageIds.join(":")}|${model}|${durationSeconds}`);
}

// Il client manda solo degli id: la forma della catena la ricostruiamo da
// pagesMeta, mai da ciò che arriva dalla rete.
export function validateChain(pageIds, pagesMeta) {
  if (!Array.isArray(pageIds) || pageIds.length < 2) {
    throw new TourError("Servono almeno due pagine per fare un video.");
  }
  if (pageIds.length > MAX_TOUR_PAGES) {
    throw new TourError(`Massimo ${MAX_TOUR_PAGES} pagine per video.`);
  }

  for (const id of pageIds) {
    if (typeof id !== "string" || !ID_RE.test(id)) {
      throw new TourError("Identificativo di pagina non valido.");
    }
    if (!pagesMeta[id]) {
      throw new TourError("Pagina non trovata.");
    }
  }

  const pairs = [];
  for (let i = 1; i < pageIds.length; i += 1) {
    const fromId = pageIds[i - 1];
    const toId = pageIds[i];
    const meta = pagesMeta[toId];
    if (meta.parentId !== fromId) {
      throw new TourError("Le pagine selezionate non formano una catena continua.");
    }
    const click = meta.parentClick;
    if (!click || !Number.isFinite(click.x) || !Number.isFinite(click.y)) {
      throw new TourError("Mancano le coordinate del click di una pagina.");
    }
    pairs.push({
      fromId,
      toId,
      click: { x: click.x, y: click.y },
      style: meta.style === "photo" ? "photo" : "illustration",
    });
  }
  return pairs;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/tour.js test/tour.test.js
git commit -m "feat: add tour ids and chain validation"
```

---

### Task 4: `lib/veo.js` — client dell'API Veo

**Files:**
- Create: `lib/veo.js`
- Test: `test/veo.test.js`

**Interfaces:**
- Consumes: niente.
- Produces:
  - `class VeoError extends Error` (`name === "VeoError"`).
  - `PRICE_PER_SECOND_USD: Record<string, Record<string, number>>` — modello → risoluzione → prezzo.
  - `costPerSecond(model, resolution): number` — 0 se il modello è sconosciuto.
  - `estimateCostUsd({ model, resolution, durationSeconds, clips }): number`
  - `extractVideoUri(operation): string`
  - `startVideo({ apiKey, model, prompt, firstFrame, lastFrame, durationSeconds, resolution, fetchImpl }): Promise<string>` — restituisce il nome dell'operazione.
  - `pollOperation({ apiKey, name, fetchImpl, intervalMs, timeoutMs, sleep, now }): Promise<object>` — l'operazione conclusa.
  - `downloadVideo({ apiKey, uri, fetchImpl }): Promise<Buffer>`

`firstFrame` e `lastFrame` sono `Buffer` PNG (l'uscita di `padTo16x9`). Tutti i parametri `fetchImpl`, `sleep`, `now` esistono per i test: in produzione si omettono.

- [ ] **Step 1: Write the failing test**

Create `test/veo.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import {
  VeoError,
  costPerSecond,
  downloadVideo,
  estimateCostUsd,
  extractVideoUri,
  pollOperation,
  startVideo,
} from "../lib/veo.js";

const LITE = "veo-3.1-lite-generate-preview";

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}

test("costPerSecond conosce i tre modelli e ricade su 0", () => {
  assert.equal(costPerSecond(LITE, "720p"), 0.05);
  assert.equal(costPerSecond("veo-3.1-fast-generate-preview", "720p"), 0.1);
  assert.equal(costPerSecond("veo-3.1-generate-preview", "720p"), 0.4);
  assert.equal(costPerSecond("modello-inventato", "720p"), 0);
  assert.equal(costPerSecond(LITE, "4k"), 0);
});

test("estimateCostUsd moltiplica clip, secondi e prezzo", () => {
  // tolleranza: sono moltiplicazioni fra decimali binari
  const stima = estimateCostUsd({ model: LITE, resolution: "720p", durationSeconds: 4, clips: 5 });
  assert.ok(Math.abs(stima - 1) < 1e-9, `stima ${stima}`);
  assert.equal(estimateCostUsd({ model: LITE, resolution: "720p", durationSeconds: 4, clips: 0 }), 0);
});

test("extractVideoUri legge l'uri dalla risposta", () => {
  const op = {
    response: { generateVideoResponse: { generatedSamples: [{ video: { uri: "https://x/v.mp4" } }] } },
  };
  assert.equal(extractVideoUri(op), "https://x/v.mp4");
});

test("extractVideoUri protesta se l'uri manca", () => {
  assert.throws(() => extractVideoUri({ response: {} }), VeoError);
  assert.throws(() => extractVideoUri(null), VeoError);
});

test("startVideo manda primo e ultimo fotogramma e restituisce il nome dell'operazione", async () => {
  let seen = null;
  const fetchImpl = async (url, init) => {
    seen = { url, init, body: JSON.parse(init.body) };
    return jsonResponse({ name: "models/veo/operations/123" });
  };

  const name = await startVideo({
    apiKey: "K",
    model: LITE,
    prompt: "muoviti",
    firstFrame: Buffer.from("primo"),
    lastFrame: Buffer.from("ultimo"),
    durationSeconds: 4,
    resolution: "720p",
    fetchImpl,
  });

  assert.equal(name, "models/veo/operations/123");
  assert.match(seen.url, /models\/veo-3\.1-lite-generate-preview:predictLongRunning$/);
  assert.equal(seen.init.headers["x-goog-api-key"], "K");
  const instance = seen.body.instances[0];
  assert.equal(instance.prompt, "muoviti");
  assert.equal(instance.image.inlineData.mimeType, "image/png");
  assert.equal(instance.image.inlineData.data, Buffer.from("primo").toString("base64"));
  assert.equal(instance.lastFrame.inlineData.data, Buffer.from("ultimo").toString("base64"));
  assert.deepEqual(seen.body.parameters, { aspectRatio: "16:9", resolution: "720p", durationSeconds: 4 });
});

test("startVideo spiega che Veo vuole un account a pagamento su 403 e 429", async () => {
  for (const status of [403, 429]) {
    const fetchImpl = async () => jsonResponse({ error: "no" }, { ok: false, status });
    await assert.rejects(
      () => startVideo({ apiKey: "K", model: LITE, prompt: "x", firstFrame: Buffer.from("a"), lastFrame: Buffer.from("b"), durationSeconds: 4, resolution: "720p", fetchImpl }),
      /pagamento/,
    );
  }
});

test("startVideo riporta gli altri errori HTTP con il loro stato", async () => {
  const fetchImpl = async () => jsonResponse({ error: "boom" }, { ok: false, status: 500 });
  await assert.rejects(
    () => startVideo({ apiKey: "K", model: LITE, prompt: "x", firstFrame: Buffer.from("a"), lastFrame: Buffer.from("b"), durationSeconds: 4, resolution: "720p", fetchImpl }),
    /500/,
  );
});

test("pollOperation aspetta finché done diventa true", async () => {
  const risposte = [{ done: false }, { done: false }, { done: true, response: { ok: 1 } }];
  let chiamate = 0;
  let dormite = 0;
  const op = await pollOperation({
    apiKey: "K",
    name: "models/veo/operations/123",
    fetchImpl: async () => jsonResponse(risposte[chiamate++]),
    sleep: async () => { dormite += 1; },
    intervalMs: 10,
    timeoutMs: 1000,
    now: () => 0,
  });
  assert.equal(chiamate, 3);
  assert.equal(dormite, 2);
  assert.deepEqual(op.response, { ok: 1 });
});

test("pollOperation si arrende dopo il timeout", async () => {
  let t = 0;
  await assert.rejects(
    () => pollOperation({
      apiKey: "K",
      name: "op",
      fetchImpl: async () => jsonResponse({ done: false }),
      sleep: async () => { t += 100000; },
      intervalMs: 10,
      timeoutMs: 1000,
      now: () => t,
    }),
    /in tempo|timeout/i,
  );
});

test("pollOperation propaga un errore dell'operazione", async () => {
  await assert.rejects(
    () => pollOperation({
      apiKey: "K",
      name: "op",
      fetchImpl: async () => jsonResponse({ done: true, error: { message: "quota finita" } }),
      sleep: async () => {},
      now: () => 0,
    }),
    /quota finita/,
  );
});

test("downloadVideo restituisce i byte del video", async () => {
  const bytes = Uint8Array.from([1, 2, 3, 4]);
  const fetchImpl = async (url, init) => {
    assert.equal(url, "https://x/v.mp4");
    assert.equal(init.headers["x-goog-api-key"], "K");
    return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer, text: async () => "" };
  };
  const buf = await downloadVideo({ apiKey: "K", uri: "https://x/v.mp4", fetchImpl });
  assert.ok(Buffer.isBuffer(buf));
  assert.deepEqual([...buf], [1, 2, 3, 4]);
});

test("downloadVideo protesta se il download fallisce", async () => {
  const fetchImpl = async () => ({ ok: false, status: 404, text: async () => "manca" });
  await assert.rejects(() => downloadVideo({ apiKey: "K", uri: "https://x/v.mp4", fetchImpl }), /404/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `Cannot find module '.../lib/veo.js'`

- [ ] **Step 3: Write minimal implementation**

Create `lib/veo.js`:

```js
const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export class VeoError extends Error {
  constructor(message) {
    super(message);
    this.name = "VeoError";
  }
}

// Prezzi al secondo in dollari, da https://ai.google.dev/gemini-api/docs/pricing
// Veo non ha piano gratuito: serve un progetto con la fatturazione attiva.
export const PRICE_PER_SECOND_USD = {
  "veo-3.1-lite-generate-preview": { "720p": 0.05, "1080p": 0.08 },
  "veo-3.1-fast-generate-preview": { "720p": 0.1, "1080p": 0.12 },
  "veo-3.1-generate-preview": { "720p": 0.4, "1080p": 0.4 },
};

export function costPerSecond(model, resolution) {
  return PRICE_PER_SECOND_USD[model]?.[resolution] ?? 0;
}

export function estimateCostUsd({ model, resolution, durationSeconds, clips }) {
  return costPerSecond(model, resolution) * durationSeconds * clips;
}

export function extractVideoUri(operation) {
  const uri = operation?.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
  if (!uri) {
    throw new VeoError("Nessun video nella risposta di Veo.");
  }
  return uri;
}

function httpError(status, text) {
  if (status === 403 || status === 429) {
    return new VeoError(
      `Veo ha rifiutato la richiesta (${status}). Veo non ha un piano gratuito: ` +
        `serve una chiave con la fatturazione attiva, e la quota potrebbe essere esaurita.`,
    );
  }
  return new VeoError(`Errore Veo ${status}: ${String(text).slice(0, 300)}`);
}

export async function startVideo({
  apiKey,
  model,
  prompt,
  firstFrame,
  lastFrame,
  durationSeconds,
  resolution,
  fetchImpl = fetch,
}) {
  const body = {
    instances: [
      {
        prompt,
        image: { inlineData: { mimeType: "image/png", data: firstFrame.toString("base64") } },
        lastFrame: { inlineData: { mimeType: "image/png", data: lastFrame.toString("base64") } },
      },
    ],
    parameters: { aspectRatio: "16:9", resolution, durationSeconds },
  };

  const resp = await fetchImpl(`${BASE_URL}/models/${model}:predictLongRunning`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    throw httpError(resp.status, await resp.text().catch(() => ""));
  }
  const data = await resp.json();
  if (!data?.name) {
    throw new VeoError("Veo non ha restituito un'operazione da seguire.");
  }
  return data.name;
}

export async function pollOperation({
  apiKey,
  name,
  fetchImpl = fetch,
  intervalMs = 10_000,
  timeoutMs = 360_000,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
}) {
  const deadline = now() + timeoutMs;

  for (;;) {
    const resp = await fetchImpl(`${BASE_URL}/${name}`, {
      headers: { "x-goog-api-key": apiKey },
    });
    if (!resp.ok) {
      throw httpError(resp.status, await resp.text().catch(() => ""));
    }
    const data = await resp.json();
    if (data?.done) {
      if (data.error) {
        throw new VeoError(`Veo ha fallito: ${data.error.message || "errore sconosciuto"}`);
      }
      return data;
    }
    if (now() >= deadline) {
      throw new VeoError("Veo non ha finito in tempo (timeout).");
    }
    await sleep(intervalMs);
  }
}

export async function downloadVideo({ apiKey, uri, fetchImpl = fetch }) {
  const resp = await fetchImpl(uri, { headers: { "x-goog-api-key": apiKey } });
  if (!resp.ok) {
    throw httpError(resp.status, await resp.text().catch(() => ""));
  }
  return Buffer.from(await resp.arrayBuffer());
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/veo.js test/veo.test.js
git commit -m "feat: add Veo 3.1 client with first/last frame support"
```

---

### Task 5: `lib/tour.js` — macchina a stati del job

**Files:**
- Modify: `lib/tour.js` (aggiunte in coda)
- Test: `test/tour.test.js` (aggiunte in coda)

**Interfaces:**
- Consumes: `validateChain()` dello stesso file (per costruire le coppie).
- Produces:
  - `createJob({ id, pairs }): Job` dove
    `Job = { id, status: "pending"|"running"|"done"|"error", clips: Clip[] }` e
    `Clip = { index, fromId, toId, click, style, status: "pending"|"running"|"ready"|"error", url: string|null, error: string|null }`.
  - `publicJob(job): { tourId, status, clips: Array<{ index, status, url, error }> }` — la forma che esce dalle API, senza dettagli interni.
  - `armJob(job): Job` — riporta a `pending` le clip non pronte, per poter riprovare dopo un errore.
  - `runJob(job, generateClip): Promise<Job>` dove `generateClip(clip) => Promise<string>` restituisce l'URL pubblico della clip.

- [ ] **Step 1: Write the failing test**

Append to `test/tour.test.js`:

```js
import { armJob, createJob, publicJob, runJob } from "../lib/tour.js";

const PAIRS = [
  { fromId: A, toId: B, click: { x: 0.2, y: 0.8 }, style: "illustration" },
  { fromId: B, toId: C, click: { x: 0.7, y: 0.1 }, style: "photo" },
];

test("createJob parte con tutte le clip in attesa", () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  assert.equal(job.status, "pending");
  assert.equal(job.clips.length, 2);
  assert.deepEqual(job.clips.map((c) => c.index), [0, 1]);
  assert.ok(job.clips.every((c) => c.status === "pending" && c.url === null && c.error === null));
  assert.equal(job.clips[1].style, "photo");
});

test("publicJob espone solo ciò che serve al client", () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  const vista = publicJob(job);
  assert.equal(vista.tourId, "t1");
  assert.equal(vista.status, "pending");
  assert.deepEqual(Object.keys(vista.clips[0]).sort(), ["error", "index", "status", "url"]);
});

test("runJob genera le clip in ordine e chiude il job", async () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  const ordine = [];
  await runJob(job, async (clip) => {
    ordine.push(clip.index);
    return `/clips/${clip.index}.mp4`;
  });
  assert.deepEqual(ordine, [0, 1]);
  assert.equal(job.status, "done");
  assert.deepEqual(job.clips.map((c) => c.status), ["ready", "ready"]);
  assert.equal(job.clips[1].url, "/clips/1.mp4");
});

test("runJob si ferma alla prima clip fallita e tiene le precedenti", async () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  await runJob(job, async (clip) => {
    if (clip.index === 1) throw new Error("Veo giù");
    return "/clips/0.mp4";
  });
  assert.equal(job.status, "error");
  assert.deepEqual(job.clips.map((c) => c.status), ["ready", "error"]);
  assert.equal(job.clips[0].url, "/clips/0.mp4");
  assert.equal(job.clips[1].error, "Veo giù");
});

test("runJob salta le clip già pronte", async () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  job.clips[0].status = "ready";
  job.clips[0].url = "/clips/gia-c-e.mp4";
  const generate = [];
  await runJob(job, async (clip) => {
    generate.push(clip.index);
    return "/clips/1.mp4";
  });
  assert.deepEqual(generate, [1]);
  assert.equal(job.clips[0].url, "/clips/gia-c-e.mp4");
});

test("armJob ripulisce le clip fallite senza toccare quelle pronte", () => {
  const job = createJob({ id: "t1", pairs: PAIRS });
  job.status = "error";
  job.clips[0].status = "ready";
  job.clips[0].url = "/clips/0.mp4";
  job.clips[1].status = "error";
  job.clips[1].error = "Veo giù";

  armJob(job);

  assert.equal(job.status, "pending");
  assert.equal(job.clips[0].status, "ready");
  assert.equal(job.clips[1].status, "pending");
  assert.equal(job.clips[1].error, null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `does not provide an export named 'createJob'`

- [ ] **Step 3: Write minimal implementation**

Append to `lib/tour.js`:

```js
// --- Job: una clip alla volta, in ordine, con lo stato leggibile dal client ---

export function createJob({ id, pairs }) {
  return {
    id,
    status: "pending",
    clips: pairs.map((pair, index) => ({
      index,
      fromId: pair.fromId,
      toId: pair.toId,
      click: pair.click,
      style: pair.style,
      status: "pending",
      url: null,
      error: null,
    })),
  };
}

export function publicJob(job) {
  return {
    tourId: job.id,
    status: job.status,
    clips: job.clips.map(({ index, status, url, error }) => ({ index, status, url, error })),
  };
}

// Dopo un errore si può riprovare: le clip già pronte restano, le altre
// tornano in attesa. Quelle su disco verranno comunque saltate dalla cache.
export function armJob(job) {
  job.status = "pending";
  for (const clip of job.clips) {
    if (clip.status !== "ready") {
      clip.status = "pending";
      clip.error = null;
      clip.url = null;
    }
  }
  return job;
}

export async function runJob(job, generateClip) {
  job.status = "running";
  for (const clip of job.clips) {
    if (clip.status === "ready") continue;
    clip.status = "running";
    try {
      clip.url = await generateClip(clip);
      clip.status = "ready";
    } catch (err) {
      clip.status = "error";
      clip.error = err.message || "errore sconosciuto";
      job.status = "error";
      return job;
    }
  }
  job.status = "done";
  return job;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/tour.js test/tour.test.js
git commit -m "feat: add tour job state machine"
```

---

### Task 6: server — endpoint `/api/tour` e generazione delle clip

**Files:**
- Modify: `server.js`
- Modify: `.env.example`

**Interfaces:**
- Consumes: `padTo16x9` (Task 1), `transitionPrompt` (Task 2), `clipId`/`tourId`/`validateChain`/`TourError` (Task 3), `startVideo`/`pollOperation`/`downloadVideo`/`extractVideoUri`/`costPerSecond` (Task 4), `createJob`/`publicJob`/`armJob`/`runJob` (Task 5).
- Produces per il client:
  - `GET /api/video-config` → `{ model, durationSeconds, resolution, costPerSecondUsd }`
  - `POST /api/tour` con `{ pageIds: string[] }` → `{ tourId, status, clips: [{ index, status, url, error }] }`
  - `GET /api/tour/:tourId` → stessa forma; 404 se il job non è in memoria.

- [ ] **Step 1: Add imports, config and the clips directory**

In `server.js`, aggiungi agli import esistenti:

```js
import { padTo16x9 } from "./lib/frames.js";
import { firstPagePrompt, photoPagePrompt, promptForChild, transitionPrompt } from "./lib/prompts.js";
import { armJob, clipId, createJob, publicJob, runJob, tourId, validateChain, TourError } from "./lib/tour.js";
import { costPerSecond, downloadVideo, extractVideoUri, pollOperation, startVideo } from "./lib/veo.js";
```

(la riga di import di `./lib/prompts.js` esiste già: aggiungi solo `transitionPrompt` alla lista.)

Sotto `const UPLOADS_DIR = ...`:

```js
const CLIPS_DIR = path.join(__dirname, "public", "clips");
```

Sotto `const GEMINI_MODEL = ...`:

```js
const VEO_MODEL = process.env.VEO_MODEL || "veo-3.1-lite-generate-preview";
const VEO_DURATION_SECONDS = Number(process.env.VEO_DURATION_SECONDS || 4);
const VEO_RESOLUTION = process.env.VEO_RESOLUTION || "720p";
```

Accanto a `await fs.mkdir(GENERATED_DIR, { recursive: true });`:

```js
await fs.mkdir(CLIPS_DIR, { recursive: true });
```

- [ ] **Step 2: Add the clip generator and the tour registry**

Subito dopo la funzione `serialize()` in `server.js`:

```js
// --- Video del percorso: un job per catena, una clip alla volta ---
const tours = new Map();

function clipPathFor(id) {
  return path.join(CLIPS_DIR, `${id}.mp4`);
}

async function generateClip(clip) {
  const id = clipId({
    fromId: clip.fromId,
    toId: clip.toId,
    model: VEO_MODEL,
    durationSeconds: VEO_DURATION_SECONDS,
  });
  const file = clipPathFor(id);
  const url = `/clips/${id}.mp4`;

  // già generata in passato: nessuna chiamata, nessun costo
  if (fssync.existsSync(file) && fssync.statSync(file).size > 0) {
    return url;
  }

  return serialize(async () => {
    const firstFrame = await padTo16x9(await fs.readFile(imagePathFor(clip.fromId)));
    const lastFrame = await padTo16x9(await fs.readFile(imagePathFor(clip.toId)));

    const operationName = await startVideo({
      apiKey: GEMINI_API_KEY,
      model: VEO_MODEL,
      prompt: transitionPrompt(clip.style, clip.click),
      firstFrame,
      lastFrame,
      durationSeconds: VEO_DURATION_SECONDS,
      resolution: VEO_RESOLUTION,
    });

    const operation = await pollOperation({ apiKey: GEMINI_API_KEY, name: operationName });
    const video = await downloadVideo({ apiKey: GEMINI_API_KEY, uri: extractVideoUri(operation) });
    await fs.writeFile(file, video);
    return url;
  });
}
```

- [ ] **Step 3: Add the three routes**

Dopo il blocco `app.post("/api/page", ...)`:

```js
app.get("/api/video-config", (_req, res) => {
  res.json({
    model: VEO_MODEL,
    durationSeconds: VEO_DURATION_SECONDS,
    resolution: VEO_RESOLUTION,
    costPerSecondUsd: costPerSecond(VEO_MODEL, VEO_RESOLUTION),
  });
});

app.post("/api/tour", async (req, res) => {
  try {
    const pairs = validateChain(req.body?.pageIds, pagesMeta);
    const id = tourId({
      pageIds: req.body.pageIds,
      model: VEO_MODEL,
      durationSeconds: VEO_DURATION_SECONDS,
    });

    let job = tours.get(id);
    if (!job) {
      job = createJob({ id, pairs });
      tours.set(id, job);
    }

    // un job già in corso non si tocca; uno finito male si riarma e riparte
    if (job.status !== "running") {
      armJob(job);
      runJob(job, generateClip).catch((err) => console.error("tour", id, err));
    }

    return res.json(publicJob(job));
  } catch (err) {
    if (err instanceof TourError) {
      return res.status(400).json({ error: err.message });
    }
    console.error(err);
    return res.status(500).json({ error: err.message || "errore del video" });
  }
});

app.get("/api/tour/:tourId", (req, res) => {
  const id = req.params.tourId;
  if (!/^[a-f0-9]{24}$/.test(id)) {
    return res.status(400).json({ error: "tourId non valido" });
  }
  const job = tours.get(id);
  if (!job) {
    return res.status(404).json({ error: "tour non trovato" });
  }
  return res.json(publicJob(job));
});
```

- [ ] **Step 4: Document the new settings**

Append to `.env.example`:

```
# --- Video del percorso (Veo 3.1) ---
# Attenzione: Veo non ha piano gratuito, serve una chiave con fatturazione attiva.
# lite $0.05/s · fast $0.10/s · standard $0.40/s (720p)
VEO_MODEL=veo-3.1-lite-generate-preview
VEO_DURATION_SECONDS=4
VEO_RESOLUTION=720p
```

- [ ] **Step 5: Verify the server boots and the routes answer**

Run in un terminale: `npm start`
In un altro:

```bash
curl -s http://localhost:3000/api/video-config
curl -s -X POST http://localhost:3000/api/tour -H "Content-Type: application/json" -d '{"pageIds":["aaaaaaaaaaaaaaaaaaaaaaaa"]}'
curl -s http://localhost:3000/api/tour/zzz
```

Expected:
1. `{"model":"veo-3.1-lite-generate-preview","durationSeconds":4,"resolution":"720p","costPerSecondUsd":0.05}`
2. `{"error":"Servono almeno due pagine per fare un video."}` con stato 400
3. `{"error":"tourId non valido"}` con stato 400

Poi ferma il server. Nessuna chiamata a Veo è ancora partita, quindi nessun costo.

- [ ] **Step 6: Run the test suite**

Run: `npm test`
Expected: PASS (i test di `lib/` non toccano il server, devono restare verdi).

- [ ] **Step 7: Commit**

```bash
git add server.js .env.example
git commit -m "feat: serve tour video jobs from the server"
```

---

### Task 7: client — bottone, conferma costo e player a catena

**Files:**
- Modify: `public/index.html`
- Modify: `public/style.css`
- Modify: `public/app.js`
- Modify: `README.md`

**Interfaces:**
- Consumes: `GET /api/video-config`, `POST /api/tour`, `GET /api/tour/:tourId` (Task 6).
- Produces: nessuna interfaccia per altri task — è l'ultimo.

- [ ] **Step 1: Add the button and the player overlay to the markup**

In `public/index.html`, dentro `<div class="controls">`, prima di `backBtn`:

```html
        <button id="tourBtn" disabled title="Trasforma il percorso in un video">🎬 Video</button>
```

Prima di `</div>` che chiude `<div class="app">` (cioè dopo `thumbStrip`):

```html
    <div id="tourOverlay" class="tour-overlay" hidden>
      <div class="tour-stage">
        <video id="tourVideoA" class="tour-video" muted playsinline></video>
        <video id="tourVideoB" class="tour-video" muted playsinline hidden></video>
        <div id="tourWaiting" class="tour-waiting" hidden>
          <div class="spinner"></div>
          <span id="tourStatus"></span>
        </div>
      </div>
      <div class="tour-bar">
        <span id="tourProgress"></span>
        <label class="tour-speed">
          velocità <span id="tourSpeedValue">2×</span>
          <input id="tourSpeed" type="range" min="1" max="4" step="0.5" value="2" />
        </label>
        <button id="tourClose" type="button">Chiudi ✕</button>
      </div>
    </div>
```

- [ ] **Step 2: Style the overlay**

Append to `public/style.css`:

```css
/* --- Video del percorso --- */
.tour-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  flex-direction: column;
  background: rgba(28, 24, 18, 0.94);
}
.tour-overlay[hidden] { display: none; }

.tour-stage {
  position: relative;
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.tour-video {
  max-width: 100%;
  max-height: 100%;
  border-radius: 6px;
  background: #000;
}
.tour-video[hidden] { display: none; }

.tour-waiting {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  align-items: center;
  justify-content: center;
  color: var(--paper);
  background: rgba(28, 24, 18, 0.7);
}
.tour-waiting[hidden] { display: none; }

.tour-bar {
  display: flex;
  align-items: center;
  gap: 20px;
  justify-content: center;
  padding: 12px 16px;
  color: var(--paper);
  border-top: 1px solid rgba(243, 234, 217, 0.2);
}
.tour-speed { display: flex; align-items: center; gap: 8px; }
.tour-bar button {
  background: var(--paper);
  color: var(--ink);
  border: none;
  border-radius: 4px;
  padding: 6px 12px;
  cursor: pointer;
}
```

- [ ] **Step 3: Wire the client logic**

In `public/app.js`, aggiungi agli elementi in `els`:

```js
  tourBtn: document.getElementById("tourBtn"),
  tourOverlay: document.getElementById("tourOverlay"),
  tourVideoA: document.getElementById("tourVideoA"),
  tourVideoB: document.getElementById("tourVideoB"),
  tourWaiting: document.getElementById("tourWaiting"),
  tourStatus: document.getElementById("tourStatus"),
  tourProgress: document.getElementById("tourProgress"),
  tourSpeed: document.getElementById("tourSpeed"),
  tourSpeedValue: document.getElementById("tourSpeedValue"),
  tourClose: document.getElementById("tourClose"),
```

In `render()`, accanto alle altre righe che abilitano i bottoni:

```js
  els.tourBtn.disabled = state.currentIndex < 1 || state.loading;
```

In coda al file, prima di `renderPhotoChip();`:

```js
// --- Video del percorso -------------------------------------------------

const tour = {
  id: null,
  clips: [],
  index: 0,
  status: "idle",
  speed: 2,
  pollTimer: null,
  waitingFor: null, // indice della clip che stiamo aspettando
};

let videoConfig = null;

async function getVideoConfig() {
  if (!videoConfig) {
    const res = await fetch("/api/video-config");
    videoConfig = await res.json();
  }
  return videoConfig;
}

function activeVideo() {
  return els.tourVideoA.hidden ? els.tourVideoB : els.tourVideoA;
}
function idleVideo() {
  return els.tourVideoA.hidden ? els.tourVideoA : els.tourVideoB;
}

function updateTourBar() {
  const pronte = tour.clips.filter((c) => c.status === "ready").length;
  els.tourProgress.textContent = `clip ${Math.min(tour.index + 1, tour.clips.length)} di ${tour.clips.length} · ${pronte} pronte`;
}

function showWaiting(text) {
  els.tourStatus.textContent = text;
  els.tourWaiting.hidden = false;
}

// Riproduce la clip i, se c'è. Se non è ancora pronta si mette in attesa:
// ci ripenserà il polling appena arriva.
function playClip(i) {
  updateTourBar();
  if (i >= tour.clips.length) {
    tour.waitingFor = null;
    showWaiting("Fine del percorso.");
    return;
  }

  const clip = tour.clips[i];
  if (clip.status === "error") {
    tour.waitingFor = null;
    showWaiting("Generazione interrotta: " + (clip.error || "errore sconosciuto"));
    return;
  }
  if (clip.status !== "ready") {
    tour.waitingFor = i;
    showWaiting(`Genero la clip ${i + 1} di ${tour.clips.length}…`);
    return;
  }

  tour.waitingFor = null;
  els.tourWaiting.hidden = true;

  // l'elemento da mostrare e quello da nascondere si scelgono PRIMA di
  // toccare hidden: activeVideo() si legge da hidden e cambierebbe risposta
  const video = idleVideo();
  const other = video === els.tourVideoA ? els.tourVideoB : els.tourVideoA;

  video.src = clip.url;
  video.playbackRate = tour.speed;
  video.hidden = false;
  other.hidden = true;
  video.currentTime = 0;
  video.play().catch(() => {});

  // precarica la prossima, così lo stacco è immediato
  const next = tour.clips[i + 1];
  if (next?.status === "ready") {
    other.src = next.url;
    other.load();
  }
}

for (const video of [els.tourVideoA, els.tourVideoB]) {
  video.addEventListener("ended", () => {
    if (video.hidden) return;
    tour.index += 1;
    playClip(tour.index);
  });
}

async function pollTour() {
  if (!tour.id) return;
  try {
    const res = await fetch(`/api/tour/${tour.id}`);
    const data = await res.json();
    if (res.ok) {
      tour.clips = data.clips;
      tour.status = data.status;
      updateTourBar();
      // se stavamo aspettando proprio questa clip, ripartiamo
      if (tour.waitingFor !== null && tour.clips[tour.waitingFor]?.status !== "pending") {
        playClip(tour.waitingFor);
      }
    }
  } catch {
    // una lettura persa non è grave: si riprova al giro dopo
  }
  if (tour.status === "pending" || tour.status === "running") {
    tour.pollTimer = setTimeout(pollTour, 3000);
  }
}

function closeTour() {
  clearTimeout(tour.pollTimer);
  tour.pollTimer = null;
  tour.id = null;
  for (const video of [els.tourVideoA, els.tourVideoB]) {
    video.pause();
    video.removeAttribute("src");
    video.load();
  }
  els.tourOverlay.hidden = true;
}

els.tourClose.addEventListener("click", closeTour);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !els.tourOverlay.hidden) closeTour();
});

els.tourSpeed.addEventListener("input", () => {
  tour.speed = Number(els.tourSpeed.value);
  els.tourSpeedValue.textContent = `${tour.speed}×`;
  els.tourVideoA.playbackRate = tour.speed;
  els.tourVideoB.playbackRate = tour.speed;
});

els.tourBtn.addEventListener("click", async () => {
  const pageIds = state.pages.slice(0, state.currentIndex + 1).map((p) => p.id);
  if (pageIds.length < 2) return;

  clearError();
  try {
    const cfg = await getVideoConfig();
    const transizioni = pageIds.length - 1;
    const costo = (transizioni * cfg.durationSeconds * cfg.costPerSecondUsd).toFixed(2);
    const ok = confirm(
      `${transizioni} transizioni × ${cfg.durationSeconds}s ≈ $${costo}\n` +
        `Le clip già generate non si pagano di nuovo.\n\nGenero il video?`,
    );
    if (!ok) return;

    const res = await fetch("/api/tour", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pageIds }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Errore ${res.status}`);

    tour.id = data.tourId;
    tour.clips = data.clips;
    tour.status = data.status;
    tour.index = 0;
    tour.waitingFor = null;
    els.tourOverlay.hidden = false;
    playClip(0);
    pollTour();
  } catch (err) {
    showError("Video non avviato: " + err.message);
  }
});
```

- [ ] **Step 4: Manual smoke test without spending anything**

Run: `npm start`, apri `http://localhost:3000`.

Verifica:
1. Con zero o una pagina il bottone `🎬 Video` è disabilitato.
2. Genera una prima pagina, clicca una volta per averne due: il bottone si abilita.
3. Premi il bottone: compare la conferma con `1 transizioni × 4s ≈ $0.20`.
4. Premi **Annulla**: non succede nulla, nessuna richiesta parte (controlla il tab Network).

- [ ] **Step 5: Manual end-to-end test (spende ~$0.40)**

Con una catena di **tre** pagine, premi `🎬 Video` e conferma.

Expected:
- L'overlay si apre e mostra "Genero la clip 1 di 2…".
- Dopo 1–3 minuti la prima clip parte da sola, a velocità 2×.
- Alla fine della prima passa alla seconda; se non è pronta torna in attesa e riparte da sola.
- Lo slider cambia la velocità durante la riproduzione.
- `Esc` e il bottone Chiudi chiudono l'overlay.
- In `public/clips/` ci sono due file `.mp4` non vuoti.
- Ripremendo `🎬 Video` sulla stessa catena il video parte **subito**, senza generare niente (cache).

Se Veo risponde 403 o 429, l'errore in cima alla pagina parla di fatturazione: è il caso di una chiave senza billing attivo.

- [ ] **Step 6: Update the README**

In `README.md`, dopo la sezione "Da cosa può partire una pagina", aggiungi:

```markdown
## Video del percorso

Il bottone `🎬 Video` trasforma la catena di pagine che hai visitato in un
filmato: ogni passaggio padre → figlio diventa una clip generata da **Veo 3.1**,
che riceve la pagina di partenza come primo fotogramma e quella di arrivo come
ultimo. Il risultato è uno zoom animato dentro il punto che avevi cliccato.

- Le clip si guardano una dopo l'altra dentro il player, a 2× di default
  (slider 1×–4×). Sempre mute.
- Le pagine con proporzioni diverse da 16:9 vengono incorniciate su fondo
  beige, mai tagliate.
- Le clip finiscono in `public/clips/` e vengono riusate: rifare lo stesso
  video non costa nulla.
- **Veo non ha piano gratuito.** Serve una chiave con la fatturazione attiva.
  Col modello di default (`veo-3.1-lite-generate-preview`, 720p, 4 s) una
  transizione costa circa $0.20, e prima di generare ti viene chiesta conferma
  con la stima totale. Il modello si cambia in `.env` con `VEO_MODEL`.
```

Nella sezione "Struttura del progetto", aggiungi le righe:

```
lib/veo.js               → client dell'API Veo (avvio, polling, download)
lib/frames.js            → padding dei fotogrammi a 16:9
lib/tour.js              → id delle clip, validazione della catena, job
public/clips/            → clip video generate (cache su disco)
```

- [ ] **Step 7: Run the full test suite**

Run: `npm test`
Expected: PASS

- [ ] **Step 8: Commit**

```bash
git add public/index.html public/style.css public/app.js README.md
git commit -m "feat: play the page chain as a Veo video tour"
```

---

## Note per chi implementa

- **La prima chiamata vera a Veo è nel Task 7, Step 5.** Tutto quello prima non spende nulla. Se il body della richiesta venisse rifiutato con un 400, il posto da guardare è `parameters` in `lib/veo.js`: la documentazione elenca `aspectRatio`, `resolution`, `durationSeconds`, ma è un modello in preview e i nomi possono cambiare. Il messaggio d'errore riporta il testo grezzo di Google, che di solito dice quale campo non gli piace.
- **I job vivono in memoria.** Riavviare il server perde lo stato ma non i file: un nuovo `POST /api/tour` sulla stessa catena ricostruisce tutto dalla cache in un attimo.
- **Perché il primo fotogramma non ha il cerchio rosso:** il marker serve a Gemini per generare l'immagine figlia, ma dentro un video comparirebbe come un oggetto rosso in scena. La posizione del click viaggia come testo nel prompt (`regionLabel`).
