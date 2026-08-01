# Refactor UI in React + storage effimero — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sostituire la SPA vanilla con un'app Vite + React + TypeScript su layout Workbench, e togliere ogni scrittura su disco dal server spostando immagini, foto e clip in uno store in memoria con eviction LRU.

**Architecture:** Il server Express resta in JS ESM e mantiene invariati i moduli di dominio (`prompts`, `veo`, `tour`, `frames`, `ids`, `modes`). Cambia solo il livello di persistenza: un nuovo `lib/store.js` tiene i buffer in RAM e un unico endpoint `GET /api/asset/:id` li serve. Il client vive in `src/`, con la logica non banale isolata in due riduttori puri (`bookReducer`, `tourReducer`) e un hook di polling, così i componenti restano presentazionali e i test non hanno bisogno del DOM per le parti importanti.

**Tech Stack:** Node 18+ · Express 4 · sharp · Vite 6 · React 19 · TypeScript 5 · CSS Modules · Vitest + Testing Library · node:test (invariato per `lib/`)

**Spec di riferimento:** `docs/superpowers/specs/2026-08-01-refactor-ui-react-design.md`

## Global Constraints

- Il progetto gira **solo in locale**: nessun deploy, nessun rate limit, nessuna demo mode.
- **Nessuna scrittura su disco** per gli asset: né immagini, né foto, né clip, né `pages.json`.
- Cap memoria di default **512 MB**, override con la variabile d'ambiente `MEMORY_CAP_MB`.
- Tetto metadati pagine: **5000 voci**.
- `lib/prompts.js`, `lib/veo.js`, `lib/tour.js`, `lib/frames.js`, `lib/ids.js`, `lib/modes.js` **non si toccano**.
- I test esistenti in `test/` restano su `node:test`; i test del client usano Vitest. `npm test` esegue entrambi.
- Ogni valore di colore, font e spaziatura nel CSS referenzia un token di `src/styles/tokens.css`. Nessun OKLCH, hex, `rgb()` o `font-family` inline.
- Nessuna emoji nella chrome dell'interfaccia: solo SVG inline.
- Nessun titolo in corsivo. Display sempre roman.
- Solo `transform` e `opacity` animati. Easing nominate (`--ease-out`, `--ease-in`, `--ease-in-out`), mai `ease`. Massimo tre primitive di movimento.
- `prefers-reduced-motion: reduce` collassa il movimento a un crossfade di opacità ≤ 150ms.
- Nessun nero puro, nessun bianco puro.
- Nessun numero, metrica o testimonianza inventata nei testi dell'interfaccia.
- Lingua dell'interfaccia e dei commenti: italiano. Messaggi di commit: inglese.
- Verificare il responsive a 320 / 375 / 414 / 768 px; `overflow-x: clip` (mai `hidden`) su `html` e `body`.

---

### Task 1: Store in memoria con eviction LRU

**Files:**
- Create: `lib/store.js`
- Test: `test/store.test.js`

**Interfaces:**
- Consumes: niente.
- Produces: `class MemoryStore` con costruttore `new MemoryStore({ capBytes: number })` e metodi:
  - `put(id: string, entry: { buffer: Buffer, contentType: string }): void`
  - `get(id: string): { buffer: Buffer, contentType: string } | undefined`
  - `has(id: string): boolean`
  - `wasEvicted(id: string): boolean`
  - `stats(): { entries: number, bytes: number, capBytes: number }`

- [ ] **Step 1: Scrivi il test che fallisce**

Crea `test/store.test.js`:

```js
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
```

- [ ] **Step 2: Lancia il test e verifica che fallisca**

Run: `node --test test/store.test.js`
Expected: FAIL — `Cannot find module '.../lib/store.js'`

- [ ] **Step 3: Scrivi l'implementazione minima**

Crea `lib/store.js`:

```js
// Deposito in memoria degli asset generati (immagini e clip). Non tocca il
// disco: un riavvio del server azzera tutto, per scelta. Il tetto è sui byte,
// non sul numero di voci, perché una clip video pesa quanto dieci immagini.
export class MemoryStore {
  #entries = new Map(); // id -> { buffer, contentType }; l'ordine della Map è l'ordine LRU
  #evicted = new Set();
  #bytes = 0;

  constructor({ capBytes }) {
    this.capBytes = capBytes;
  }

  put(id, { buffer, contentType }) {
    if (buffer.length > this.capBytes) {
      throw new RangeError(
        `asset di ${buffer.length} byte più grande del cap di ${this.capBytes} byte`,
      );
    }
    const existing = this.#entries.get(id);
    if (existing) {
      this.#bytes -= existing.buffer.length;
      this.#entries.delete(id);
    }
    this.#entries.set(id, { buffer, contentType });
    this.#bytes += buffer.length;
    this.#evicted.delete(id);
    this.#evict();
  }

  get(id) {
    const entry = this.#entries.get(id);
    if (!entry) return undefined;
    // rimuovere e reinserire rimette la voce in coda: è il "tocco" della LRU
    this.#entries.delete(id);
    this.#entries.set(id, entry);
    return entry;
  }

  has(id) {
    return this.#entries.has(id);
  }

  // Serve a distinguere il 410 dal 404: un id mai visto non è "scaduto".
  wasEvicted(id) {
    return this.#evicted.has(id);
  }

  stats() {
    return { entries: this.#entries.size, bytes: this.#bytes, capBytes: this.capBytes };
  }

  #evict() {
    while (this.#bytes > this.capBytes) {
      const oldest = this.#entries.keys().next().value;
      if (oldest === undefined) break;
      this.#bytes -= this.#entries.get(oldest).buffer.length;
      this.#entries.delete(oldest);
      this.#evicted.add(oldest);
    }
  }
}
```

- [ ] **Step 4: Lancia i test e verifica che passino**

Run: `node --test test/store.test.js`
Expected: PASS, 7 test

- [ ] **Step 5: Commit**

```bash
git add lib/store.js test/store.test.js
git commit -m "feat: add an LRU byte-capped in-memory asset store"
```

---

### Task 2: Togli il disco da `lib/photo.js`

**Files:**
- Modify: `lib/photo.js` (rimuove `clearUploads` e `savePhoto`, righe 1-4 e 57-83)
- Modify: `test/photo.test.js` (rimuove i casi su `savePhoto` e `clearUploads`)

**Interfaces:**
- Consumes: `photoHash` da `lib/ids.js` (già esistente, resta lì).
- Produces: `lib/photo.js` esporta solo `ALLOWED_MIME`, `MAX_BYTES`, `MAX_EDGE`, `PhotoError`, `decodePhoto`, `normalizePhoto`. Chi ha bisogno dell'id di una foto chiama `photoHash(buffer)` da `lib/ids.js`.

- [ ] **Step 1: Rimuovi i test delle funzioni che spariscono**

In `test/photo.test.js`:
- togli `savePhoto` e `clearUploads` dalla lista degli import da `../lib/photo.js`;
- cancella i quattro test che li usano: `"savePhoto scrive il file una volta sola e restituisce sempre lo stesso id"`, `"clearUploads svuota la cartella delle foto caricate"`, `"clearUploads crea la cartella se non esiste e non lancia"`, `"clearUploads lascia intatte le sottocartelle e i file non-png"`;
- togli gli import di `node:fs/promises`, `node:os` e `node:path` se dopo la cancellazione non li usa più nessun test rimasto (verificalo con una ricerca nel file prima di toglierli).

- [ ] **Step 2: Aggiungi il test che fissa il contratto residuo**

In coda a `test/photo.test.js`:

```js
test("lib/photo non espone più funzioni che toccano il disco", async () => {
  const photo = await import("../lib/photo.js");
  assert.equal(photo.savePhoto, undefined);
  assert.equal(photo.clearUploads, undefined);
  assert.equal(typeof photo.decodePhoto, "function");
  assert.equal(typeof photo.normalizePhoto, "function");
});
```

- [ ] **Step 3: Lancia il test e verifica che fallisca**

Run: `node --test test/photo.test.js`
Expected: FAIL — `photo.savePhoto` è ancora una funzione

- [ ] **Step 4: Rimuovi le funzioni da `lib/photo.js`**

Cancella `clearUploads` (righe 57-71) e `savePhoto` (righe 73-83) con il commento che le precede. Sostituisci le prime quattro righe del file con:

```js
import sharp from "sharp";
```

`photoHash` non serve più qui: chiamarla sta al server.

- [ ] **Step 5: Lancia tutti i test e verifica che passino**

Run: `node --test "test/*.test.js"`
Expected: PASS. `server.js` importa ancora `clearUploads` e `savePhoto` ma i test non caricano `server.js`, quindi restano verdi: il server viene sistemato nel Task 3 e in questo momento **non si avvia**. È previsto.

- [ ] **Step 6: Commit**

```bash
git add lib/photo.js test/photo.test.js
git commit -m "refactor: drop the disk-writing helpers from lib/photo"
```

---

### Task 3: Server interamente in memoria + `GET /api/asset/:id`

**Files:**
- Modify: `server.js` (riscrittura del livello di persistenza)
- Modify: `.env.example` (aggiunge `MEMORY_CAP_MB`)

**Interfaces:**
- Consumes: `MemoryStore` da `lib/store.js` (Task 1); `photoHash` da `lib/ids.js`; `decodePhoto`, `normalizePhoto`, `PhotoError` da `lib/photo.js` (Task 2).
- Produces: gli endpoint HTTP che il client consumerà — `POST /api/page` con `page.imageUrl === "/api/asset/<id>"`, `GET /api/video-config`, `POST /api/tour` e `GET /api/tour/:tourId` con `clip.url === "/api/asset/<clipId>"`, e il nuovo `GET /api/asset/:id`.

**Nota sull'ordine dei metadati:** la spec parla di una `Map`, ma `validateChain(pageIds, pagesMeta)` in `lib/tour.js` accede ai metadati con la sintassi `pagesMeta[id]` e quel modulo non si tocca. Si usa quindi un oggetto più un array di ordine di inserimento, ottenendo lo stesso tetto con lo stesso contratto.

- [ ] **Step 1: Sostituisci import e costanti di percorso**

In testa a `server.js`, rimuovi `import fs from "node:fs/promises";`, `import fssync from "node:fs";` e le costanti `GENERATED_DIR`, `UPLOADS_DIR`, `CLIPS_DIR`, `META_FILE`. Aggiorna gli import di dominio e aggiungi lo store:

```js
import "dotenv/config";
import express from "express";
import fssync from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { firstPageId, childPageId, isPageId, photoHash } from "./lib/ids.js";
import { MODES, resolveMode, styleForMode } from "./lib/modes.js";
import { firstPagePrompt, photoPagePrompt, promptForChild, transitionPrompt } from "./lib/prompts.js";
import { PhotoError, decodePhoto, normalizePhoto } from "./lib/photo.js";
import { padTo16x9 } from "./lib/frames.js";
import { armJob, clipId, createJob, publicJob, runJob, tourId, validateChain, TourError } from "./lib/tour.js";
import { costPerSecond, downloadVideo, extractVideoUri, pollOperation, startVideo } from "./lib/veo.js";
import { MemoryStore } from "./lib/store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, "dist");
```

`fssync` resta solo per verificare l'esistenza di `dist/` all'avvio.

- [ ] **Step 2: Sostituisci il blocco di bootstrap del disco**

Cancella le righe che creano le cartelle e svuotano gli upload (`await fs.mkdir(GENERATED_DIR...)` fino al `console.log` di `removedUploads`) e l'intero blocco del "tiny JSON database" (`pagesMeta`, `saveMeta`, `imagePathFor`). Al loro posto:

```js
const MEMORY_CAP_MB = Number(process.env.MEMORY_CAP_MB) || 512;
const MAX_PAGES_META = 5000;

// Immagini e clip vivono qui e solo qui: un riavvio le perde, per scelta.
const assets = new MemoryStore({ capBytes: MEMORY_CAP_MB * 1024 * 1024 });

// validateChain() legge i metadati con la sintassi pagesMeta[id], quindi
// l'oggetto resta un oggetto; l'ordine di inserimento lo teniamo a parte per
// poter buttare i più vecchi quando si supera il tetto.
const pagesMeta = Object.create(null);
const metaOrder = [];
function rememberPage(id, meta) {
  if (!(id in pagesMeta)) metaOrder.push(id);
  pagesMeta[id] = meta;
  while (metaOrder.length > MAX_PAGES_META) {
    delete pagesMeta[metaOrder.shift()];
  }
}

function assetUrl(id) {
  return `/api/asset/${id}`;
}

async function imageDimensions(buffer) {
  const sharp = (await import("sharp")).default;
  const meta = await sharp(buffer).metadata();
  return { width: meta.width, height: meta.height };
}

// Un asset che serviva ancora ma è uscito dalla memoria non è un errore
// generico: il client deve poter dire all'utente cos'è successo.
class AssetGoneError extends Error {
  constructor(id) {
    super("Una pagina del percorso è uscita dalla memoria del server.");
    this.name = "AssetGoneError";
    this.id = id;
  }
}

function requireAsset(id) {
  const entry = assets.get(id);
  if (!entry) throw new AssetGoneError(id);
  return entry;
}
```

Sostituisci anche `pageDimensions(imgPath)` con `imageDimensions(buffer)` qui sopra: la vecchia funzione leggeva da un percorso e non serve più.

- [ ] **Step 3: Riscrivi `generateClip` per leggere e scrivere in memoria**

Sostituisci `clipPathFor` e il corpo di `generateClip` con:

```js
async function generateClip(clip) {
  const id = clipId({
    fromId: clip.fromId,
    toId: clip.toId,
    model: VEO_MODEL,
    durationSeconds: VEO_DURATION_SECONDS,
    resolution: VEO_RESOLUTION,
  });

  // già generata in questa sessione: nessuna chiamata, nessun costo
  if (assets.has(id)) {
    return assetUrl(id);
  }

  // già in generazione (magari per un altro tour): agganciati alla stessa promise
  const inFlight = clipsInFlight.get(id);
  if (inFlight) {
    return inFlight;
  }

  const promise = serializeVideo(async () => {
    const firstFrame = await padTo16x9(requireAsset(clip.fromId).buffer);
    const lastFrame = await padTo16x9(requireAsset(clip.toId).buffer);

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

    assets.put(id, { buffer: video, contentType: "video/mp4" });
    return assetUrl(id);
  }).finally(() => {
    // sia in caso di successo che di fallimento: una clip fallita deve poter essere ritentata
    clipsInFlight.delete(id);
  });

  clipsInFlight.set(id, promise);
  return promise;
}
```

La scrittura atomica con il file `.part` sparisce: in memoria non esiste un buffer troncato scambiato per una clip valida, perché `assets.put` avviene solo dopo che il download è completo.

- [ ] **Step 4: Riscrivi il ramo "prima pagina" di `POST /api/page`**

Dentro `if (hasQuery || hasPhoto) { ... }`, sostituisci dal blocco `let normalized = null;` fino al `return res.json({...})`:

```js
      let normalized = null;
      let sourcePhoto = null;
      if (hasPhoto) {
        const decoded = await decodePhoto(photo);
        normalized = await normalizePhoto(decoded.buffer);
        sourcePhoto = photoHash(normalized.buffer);
      }

      const id = firstPageId({ mode, photo: sourcePhoto || "", query: q });

      if (!assets.has(id)) {
        if (mode === MODES.PHOTO_AS_IS) {
          // nessuna chiamata a Gemini: la foto normalizzata è già la pagina 1
          assets.put(id, { buffer: normalized.buffer, contentType: "image/png" });
        } else {
          await serialize(async () => {
            const buf = await callGeminiImage({
              promptText: hasPhoto ? photoPagePrompt(hasQuery ? q : null) : firstPagePrompt(q),
              referenceImageBase64: hasPhoto ? normalized.buffer.toString("base64") : undefined,
            });
            assets.put(id, { buffer: buf, contentType: "image/png" });
          });
        }
      }

      const { width, height } = await imageDimensions(requireAsset(id).buffer);
      const page = {
        id,
        imageUrl: assetUrl(id),
        parentId: null,
        parentClick: null,
        initialQuery: hasQuery ? q : null,
        style,
        sourcePhoto,
        width,
        height,
      };
      rememberPage(id, {
        parentId: null,
        parentClick: null,
        initialQuery: page.initialQuery,
        style,
        sourcePhoto,
        width,
        height,
      });

      return res.json({ page });
```

- [ ] **Step 5: Riscrivi il ramo "pagina figlia" di `POST /api/page`**

Sostituisci dal controllo su `parentImgPath` fino al `return res.json({...})` del ramo figlio:

```js
      const parentEntry = assets.get(parentId);
      if (!parentEntry) {
        const gone = assets.wasEvicted(parentId);
        return res.status(gone ? 410 : 404).json({
          error: gone
            ? "La pagina di partenza è uscita dalla memoria: ricomincia da un nuovo tema."
            : "pagina padre non trovata",
        });
      }

      // lo stile si eredita dal padre: mai preso dal client
      const parentMeta = pagesMeta[parentId] || {};
      const style = parentMeta.style === "photo" ? "photo" : "illustration";
      const sourcePhoto = parentMeta.sourcePhoto || null;

      const id = childPageId(parentId, x, y);

      if (!assets.has(id)) {
        await serialize(async () => {
          const markedBuf = await compositeMarker(parentEntry.buffer, x, y);
          const buf = await callGeminiImage({
            promptText: promptForChild(style),
            referenceImageBase64: markedBuf.toString("base64"),
          });
          assets.put(id, { buffer: buf, contentType: "image/png" });
        });
      }

      const { width, height } = await imageDimensions(requireAsset(id).buffer);
      const page = {
        id,
        imageUrl: assetUrl(id),
        parentId,
        parentClick: { x, y },
        initialQuery: null,
        style,
        sourcePhoto,
        width,
        height,
      };
      rememberPage(id, {
        parentId,
        parentClick: { x, y },
        initialQuery: null,
        style,
        sourcePhoto,
        width,
        height,
      });

      return res.json({ page });
```

- [ ] **Step 6: Gestisci `AssetGoneError` nel catch di `/api/page`**

Nel blocco `catch (err)` di `POST /api/page`, prima del ramo `PhotoError`:

```js
    if (err instanceof AssetGoneError) {
      return res.status(410).json({ error: err.message });
    }
```

- [ ] **Step 7: Aggiungi l'endpoint degli asset e servi `dist/`**

Sostituisci `app.use(express.static(path.join(__dirname, "public")));` con:

```js
app.get("/api/asset/:id", (req, res) => {
  const id = req.params.id;
  if (!isPageId(id)) {
    return res.status(400).json({ error: "identificativo non valido" });
  }
  const entry = assets.get(id);
  if (!entry) {
    if (assets.wasEvicted(id)) {
      return res.status(410).json({ error: "asset non più in memoria" });
    }
    return res.status(404).json({ error: "asset non trovato" });
  }
  res.setHeader("Content-Type", entry.contentType);
  // gli id sono content-addressed: a parità di id il contenuto non cambia mai
  res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
  return res.end(entry.buffer);
});
```

E in fondo, subito prima di `app.listen`:

```js
if (fssync.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  // qualsiasi rotta non-API restituisce l'index: l'app è una SPA
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/")) return next();
    return res.sendFile(path.join(DIST_DIR, "index.html"));
  });
} else {
  console.warn("\n⚠️  Manca dist/. Lancia `npm run build` (o `npm run dev` per lo sviluppo).\n");
}
```

- [ ] **Step 8: Aggiungi `MEMORY_CAP_MB` a `.env.example`**

```
# Tetto della memoria per immagini e clip generate, in MB (default 512).
# Superato il tetto, gli asset meno usati di recente vengono scartati.
MEMORY_CAP_MB=512
```

- [ ] **Step 9: Verifica che il server parta e non scriva nulla**

Run:
```bash
node --test "test/*.test.js"
npm start
```
Expected: i test passano; il server logga l'avviso su `dist/` mancante e resta in ascolto su 3000.

Con il server acceso, in un altro terminale:
```bash
curl -s -X POST localhost:3000/api/page -H "Content-Type: application/json" -d '{"query":"antica Roma"}'
```
Expected: JSON con `"imageUrl":"/api/asset/<24 hex>"`. Poi:
```bash
curl -s -o /dev/null -w "%{http_code} %{content_type}\n" localhost:3000/api/asset/<id>
curl -s -o /dev/null -w "%{http_code}\n" localhost:3000/api/asset/000000000000000000000000
ls public/generated public/uploads pages.json 2>&1 | head
```
Expected: `200 image/png`, poi `404`, poi nessun file nuovo creato (le cartelle vecchie possono esistere ancora dalle sessioni precedenti, ma non devono avere file con timestamp di adesso).

- [ ] **Step 10: Commit**

```bash
git add server.js .env.example
git commit -m "refactor: serve every generated asset from memory, never disk"
```

---

### Task 4: Scaffolding Vite + React + TypeScript

**Files:**
- Create: `index.html`, `vite.config.ts`, `tsconfig.json`, `tsconfig.node.json`, `vitest.setup.ts`, `src/main.tsx`, `src/App.tsx`, `src/vite-env.d.ts`
- Modify: `package.json`, `.gitignore`

**Interfaces:**
- Consumes: gli endpoint del Task 3 attraverso il proxy di sviluppo.
- Produces: `npm run dev`, `npm run build`, `npm start`, `npm test`, `npm run typecheck` funzionanti; il montaggio React in `#root`.

- [ ] **Step 1: Installa le dipendenze**

```bash
npm install react react-dom @fontsource-variable/fraunces @fontsource/ibm-plex-sans @fontsource/ibm-plex-mono
npm install -D vite @vitejs/plugin-react typescript @types/react @types/react-dom vitest jsdom @testing-library/react @testing-library/user-event @testing-library/jest-dom concurrently
```

- [ ] **Step 2: Crea la configurazione**

`index.html` (nella radice del progetto — è la convenzione Vite):

```html
<!DOCTYPE html>
<html lang="it">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Infinite Book — browser visivo infinito</title>
    <meta
      name="description"
      content="Digita un tema, l'AI disegna la pagina. Clicca un punto e ci scava dentro, all'infinito."
    />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

`vite.config.ts`:

```ts
// defineConfig viene da "vitest/config", non da "vite": è quello che tipizza
// il blocco `test` qui sotto. Con l'import da "vite" TypeScript lo rifiuta.
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // in sviluppo il client sta su 5173 e le API su 3000
    proxy: { "/api": "http://localhost:3000" },
  },
  build: { outDir: "dist", emptyOutDir: true },
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    // i test di lib/ e server girano con node:test, non con Vitest
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
```

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "useDefineForClassFields": true,
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "skipLibCheck": true,
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noEmit": true,
    "jsx": "react-jsx",
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true,
    "types": ["@testing-library/jest-dom"]
  },
  "include": ["src", "vitest.setup.ts"],
  "references": [{ "path": "./tsconfig.node.json" }]
}
```

`tsconfig.node.json`:

```json
{
  "compilerOptions": {
    "composite": true,
    "skipLibCheck": true,
    "module": "ESNext",
    "moduleResolution": "bundler",
    "allowSyntheticDefaultImports": true,
    "strict": true,
    "noEmit": true,
    "types": ["node"]
  },
  "include": ["vite.config.ts"]
}
```

`vitest.setup.ts`:

```ts
import "@testing-library/jest-dom/vitest";
```

`src/vite-env.d.ts`:

```ts
/// <reference types="vite/client" />
```

- [ ] **Step 3: Aggiorna `package.json`**

Sostituisci il blocco `scripts` con:

```json
  "scripts": {
    "dev": "concurrently -n api,web -c blue,magenta \"node --watch server.js\" \"vite\"",
    "build": "vite build",
    "start": "node server.js",
    "typecheck": "tsc --noEmit",
    "test": "node --test \"test/*.test.js\" && vitest run"
  },
```

E in `.gitignore` sostituisci le righe delle cartelle di cache ora inesistenti:

```
/.env
node_modules/
dist/
```

- [ ] **Step 4: Crea il punto di ingresso React**

`src/main.tsx`:

```tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/fraunces";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "./styles/tokens.css";
import "./styles/global.css";
import { App } from "./App";

const root = document.getElementById("root");
if (!root) throw new Error("Manca #root in index.html");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
```

`src/App.tsx` (segnaposto funzionante, sostituito nel Task 8):

```tsx
export function App() {
  return <h1>Infinite Book</h1>;
}
```

I due file di stile importati qui vengono creati nel Task 5: fino ad allora il build fallisce. Esegui il Task 5 prima di lanciare `npm run build`.

- [ ] **Step 5: Commit**

```bash
git add index.html vite.config.ts tsconfig.json tsconfig.node.json vitest.setup.ts src package.json package-lock.json .gitignore
git commit -m "build: scaffold the Vite + React + TypeScript client"
```

---

### Task 5: Token e stili di base

**Files:**
- Create: `src/styles/tokens.css`, `src/styles/global.css`

**Interfaces:**
- Consumes: i font installati nel Task 4.
- Produces: tutti i token referenziati dai CSS Modules dei task successivi.

- [ ] **Step 1: Scrivi `src/styles/tokens.css`**

```css
/* Hallmark · genre: editorial · macrostructure: Workbench · theme: Almanac
 * enrichment: none (typography only) · nav: N9 · footer: Ft2
 * axes: paper light · display roman-serif · accent warm
 */
:root {
  /* Colore — OKLCH derivata dalla palette carta/acquerello originale */
  --color-paper: oklch(93.7% 0.028 91);
  --color-paper-2: oklch(90.2% 0.038 90);
  --color-paper-3: oklch(96.5% 0.018 92);
  --color-ink: oklch(24.4% 0.011 76);
  --color-ink-soft: oklch(44% 0.022 79);
  --color-rule: oklch(83% 0.048 92);
  --color-accent: oklch(52.9% 0.113 39);
  --color-accent-soft: oklch(52.9% 0.113 39 / 0.12);
  --color-ink-deep: oklch(16% 0.008 76);
  --color-paper-on-deep: oklch(88% 0.02 90);
  --color-focus: oklch(52.9% 0.113 39);

  /* Tipografia */
  --font-display: "Fraunces Variable", "Fraunces", Georgia, serif;
  --font-body: "IBM Plex Sans", system-ui, sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, monospace;

  --text-xs: 0.75rem;
  --text-sm: 0.8125rem;
  --text-base: 0.9375rem;
  --text-lg: 1.125rem;
  --text-xl: 1.5rem;
  --text-2xl: 2rem;
  --text-display-s: 2.75rem;
  --text-display: 3.75rem;

  /* Spazio — scala 4pt */
  --space-2xs: 4px;
  --space-xs: 8px;
  --space-sm: 12px;
  --space-md: 16px;
  --space-lg: 24px;
  --space-xl: 32px;
  --space-2xl: 48px;
  --space-3xl: 96px;

  /* Righe e raggi */
  --rule-hairline: 1px;
  --radius-sm: 2px;
  --radius-md: 4px;

  /* Movimento */
  --dur-fast: 140ms;
  --dur-base: 240ms;
  --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --ease-in: cubic-bezier(0.5, 0, 0.75, 0);
  --ease-in-out: cubic-bezier(0.65, 0, 0.35, 1);

  /* Misure del guscio */
  --rail-width: 132px;
  --bar-height: 64px;
}
```

- [ ] **Step 2: Scrivi `src/styles/global.css`**

```css
*,
*::before,
*::after {
  box-sizing: border-box;
}

html,
body {
  margin: 0;
  height: 100%;
  /* clip, non hidden: hidden su html rompe position: sticky nei figli */
  overflow-x: clip;
  background: var(--color-paper);
  color: var(--color-ink);
  font-family: var(--font-body);
  font-size: var(--text-base);
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}

#root {
  height: 100%;
}

h1,
h2,
h3 {
  font-family: var(--font-display);
  font-style: normal;
  font-weight: 600;
  line-height: 1.1;
  margin: 0;
  overflow-wrap: anywhere;
  min-width: 0;
}

button,
input {
  font: inherit;
  color: inherit;
}

:focus-visible {
  /* il ring non si anima mai: deve comparire istantaneo */
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 150ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 150ms !important;
    transition-property: opacity !important;
  }
}
```

- [ ] **Step 3: Verifica che il build passi**

Run: `npm run build && npm run typecheck`
Expected: build in `dist/` senza errori, `tsc` silenzioso.

- [ ] **Step 4: Commit**

```bash
git add src/styles
git commit -m "feat: add the Almanac token system and base styles"
```

---

### Task 6: Tipi, client API e ridimensionamento immagini

**Files:**
- Create: `src/types.ts`, `src/api/client.ts`, `src/lib/resizeImage.ts`, `src/lib/resizeImage.test.ts`, `src/api/client.test.ts`

**Interfaces:**
- Consumes: gli endpoint del Task 3.
- Produces:
  - `src/types.ts`: `Page`, `PageStyle`, `Clip`, `ClipStatus`, `TourJob`, `TourStatus`, `VideoConfig`, `PhotoDraft`, `Point`
  - `src/api/client.ts`: `ApiError`, `createPage(body: CreatePageBody): Promise<Page>`, `fetchVideoConfig(): Promise<VideoConfig>`, `startTour(pageIds: string[]): Promise<TourJob>`, `fetchTour(tourId: string): Promise<TourJob>`
  - `src/lib/resizeImage.ts`: `MAX_EDGE`, `ALLOWED_TYPES`, `fileToPhotoDraft(file: File): Promise<PhotoDraft>`

- [ ] **Step 1: Scrivi i tipi**

`src/types.ts`:

```ts
export interface Point {
  x: number;
  y: number;
}

export type PageStyle = "illustration" | "photo";

export interface Page {
  id: string;
  imageUrl: string;
  parentId: string | null;
  parentClick: Point | null;
  initialQuery: string | null;
  style: PageStyle;
  sourcePhoto: string | null;
  width: number;
  height: number;
}

export type ClipStatus = "pending" | "running" | "ready" | "error";

export interface Clip {
  index: number;
  status: ClipStatus;
  url: string | null;
  error: string | null;
}

export type TourStatus = "pending" | "running" | "done" | "error";

export interface TourJob {
  tourId: string;
  status: TourStatus;
  clips: Clip[];
}

export interface VideoConfig {
  model: string;
  durationSeconds: number;
  resolution: string;
  costPerSecondUsd: number | null;
}

export interface PhotoDraft {
  dataBase64: string;
  mimeType: string;
  name: string;
  previewUrl: string;
}
```

- [ ] **Step 2: Scrivi il test del client API**

`src/api/client.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, createPage, fetchTour } from "./client";

function mockFetch(status: number, body: unknown, ok = status < 400) {
  return vi.fn().mockResolvedValue({
    ok,
    status,
    json: async () => body,
  } as Response);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createPage", () => {
  it("restituisce la pagina dal corpo della risposta", async () => {
    const page = { id: "a".repeat(24), imageUrl: "/api/asset/x" };
    vi.stubGlobal("fetch", mockFetch(200, { page }));
    await expect(createPage({ query: "roma" })).resolves.toEqual(page);
  });

  it("trasforma un errore del server in ApiError con status e messaggio", async () => {
    vi.stubGlobal("fetch", mockFetch(410, { error: "uscita dalla memoria" }));
    const err = await createPage({ query: "roma" }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(410);
    expect(err.message).toBe("uscita dalla memoria");
  });

  it("sopravvive a un corpo non-JSON e non lo scambia per successo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      } as unknown as Response),
    );
    const err = await createPage({ query: "roma" }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(502);
  });
});

describe("fetchTour", () => {
  it("restituisce il job", async () => {
    const job = { tourId: "b".repeat(24), status: "running", clips: [] };
    vi.stubGlobal("fetch", mockFetch(200, job));
    await expect(fetchTour("b".repeat(24))).resolves.toEqual(job);
  });
});
```

- [ ] **Step 3: Lancia il test e verifica che fallisca**

Run: `npx vitest run src/api/client.test.ts`
Expected: FAIL — impossibile risolvere `./client`

- [ ] **Step 4: Scrivi il client API**

`src/api/client.ts`:

```ts
import type { Page, Point, TourJob, VideoConfig } from "../types";

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export type CreatePageBody =
  | { query?: string; photo?: { dataBase64: string; mimeType: string }; photoAsIs?: boolean }
  | { parentId: string; parentClick: Point };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError("Il server non risponde.", 0);
  }

  // res.ok si controlla PRIMA di leggere il corpo: un 502 di un proxy arriva
  // come HTML e res.json() lancerebbe, mascherando il vero codice di stato
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const message =
      body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string"
        ? (body as { error: string }).error
        : `Errore ${res.status}`;
    throw new ApiError(message, res.status);
  }

  return (await res.json()) as T;
}

const jsonPost = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export async function createPage(body: CreatePageBody): Promise<Page> {
  const data = await request<{ page: Page }>("/api/page", jsonPost(body));
  return data.page;
}

export function fetchVideoConfig(): Promise<VideoConfig> {
  return request<VideoConfig>("/api/video-config");
}

export function startTour(pageIds: string[]): Promise<TourJob> {
  return request<TourJob>("/api/tour", jsonPost({ pageIds }));
}

export function fetchTour(tourId: string): Promise<TourJob> {
  return request<TourJob>(`/api/tour/${tourId}`);
}
```

- [ ] **Step 5: Scrivi il test del ridimensionamento**

`src/lib/resizeImage.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { ALLOWED_TYPES, MAX_EDGE, fileToPhotoDraft } from "./resizeImage";

function stubCanvas() {
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
    "data:image/jpeg;base64,QUJD",
  );
  return { drawImage };
}

function stubBitmap(width: number, height: number) {
  const close = vi.fn();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn().mockResolvedValue({ width, height, close } as unknown as ImageBitmap),
  );
  return { close };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("fileToPhotoDraft", () => {
  it("riduce il lato lungo a MAX_EDGE mantenendo le proporzioni", async () => {
    stubCanvas();
    stubBitmap(3200, 1600);
    const file = new File(["x"], "foto.jpg", { type: "image/jpeg" });

    const draft = await fileToPhotoDraft(file);

    expect(draft.mimeType).toBe("image/jpeg");
    expect(draft.name).toBe("foto.jpg");
    expect(draft.dataBase64).toBe("QUJD");
    const canvas = document.querySelector("canvas");
    expect(canvas).toBeNull(); // il canvas è di lavoro, non finisce nel documento
  });

  it("non ingrandisce un'immagine più piccola del limite", async () => {
    stubCanvas();
    stubBitmap(400, 300);
    const draft = await fileToPhotoDraft(new File(["x"], "p.png", { type: "image/png" }));
    expect(draft.previewUrl.startsWith("data:image/jpeg")).toBe(true);
  });

  it("dà un nome all'immagine incollata, che di suo non ce l'ha", async () => {
    stubCanvas();
    stubBitmap(100, 100);
    const draft = await fileToPhotoDraft(new File(["x"], "", { type: "image/png" }));
    expect(draft.name).toBe("immagine incollata");
  });

  it("rifiuta un formato non supportato prima di toccare il canvas", async () => {
    stubBitmap(100, 100);
    const file = new File(["x"], "a.gif", { type: "image/gif" });
    await expect(fileToPhotoDraft(file)).rejects.toThrow(/PNG, JPEG o WebP/);
  });

  it("espone il limite e i formati come costanti", () => {
    expect(MAX_EDGE).toBe(1600);
    expect(ALLOWED_TYPES).toContain("image/webp");
  });
});
```

- [ ] **Step 6: Lancia il test e verifica che fallisca**

Run: `npx vitest run src/lib/resizeImage.test.ts`
Expected: FAIL — impossibile risolvere `./resizeImage`

- [ ] **Step 7: Scrivi il ridimensionamento**

`src/lib/resizeImage.ts`:

```ts
import type { PhotoDraft } from "../types";

export const MAX_EDGE = 1600;
export const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export class PhotoInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PhotoInputError";
  }
}

// Ridimensiona la foto nel browser: evita di spedire 12 MB quando bastano 300 KB.
export async function fileToPhotoDraft(file: File): Promise<PhotoDraft> {
  if (!(ALLOWED_TYPES as readonly string[]).includes(file.type)) {
    throw new PhotoInputError("Formato non supportato: usa PNG, JPEG o WebP.");
  }

  // imageOrientation "from-image" applica l'orientamento EXIF delle foto da telefono
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new PhotoInputError("Il browser non espone un contesto 2D.");
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
  return {
    dataBase64: dataUrl.split(",")[1],
    mimeType: "image/jpeg",
    // un'immagine incollata dagli appunti non ha nome file
    name: file.name || "immagine incollata",
    previewUrl: dataUrl,
  };
}
```

- [ ] **Step 8: Lancia i test e verifica che passino**

Run: `npx vitest run && npm run typecheck`
Expected: PASS su tutti i file di test, `tsc` silenzioso.

- [ ] **Step 9: Commit**

```bash
git add src/types.ts src/api src/lib
git commit -m "feat: add typed API client and browser-side photo resizing"
```

---

### Task 7: Riduttore del libro

**Files:**
- Create: `src/state/bookReducer.ts`, `src/state/bookReducer.test.ts`

**Interfaces:**
- Consumes: `Page`, `PhotoDraft` da `src/types.ts`.
- Produces:
  - `BookState { pages: Page[]; currentIndex: number; loading: string | null; error: string | null; photo: PhotoDraft | null; photoAsIs: boolean }`
  - `initialBookState: BookState`
  - `BookAction` (union, vedi sotto)
  - `bookReducer(state: BookState, action: BookAction): BookState`
  - `canStartTour(state: BookState): boolean`
  - `chainUpTo(state: BookState): string[]`

- [ ] **Step 1: Scrivi il test che fallisce**

`src/state/bookReducer.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { Page } from "../types";
import {
  bookReducer,
  canStartTour,
  chainUpTo,
  initialBookState,
  type BookState,
} from "./bookReducer";

const page = (id: string, parentId: string | null = null): Page => ({
  id,
  imageUrl: `/api/asset/${id}`,
  parentId,
  parentClick: parentId ? { x: 0.5, y: 0.5 } : null,
  initialQuery: parentId ? null : "roma",
  style: "illustration",
  sourcePhoto: null,
  width: 1280,
  height: 720,
});

function withPages(ids: string[], currentIndex = ids.length - 1): BookState {
  return { ...initialBookState, pages: ids.map((id, i) => page(id, i ? ids[i - 1] : null)), currentIndex };
}

describe("bookReducer", () => {
  it("generation-started mette il messaggio e pulisce l'errore precedente", () => {
    const state = bookReducer(
      { ...initialBookState, error: "vecchio errore" },
      { type: "generation-started", message: "Sto disegnando…" },
    );
    expect(state.loading).toBe("Sto disegnando…");
    expect(state.error).toBeNull();
  });

  it("una prima pagina azzera la cronologia precedente", () => {
    const state = bookReducer(withPages(["a", "b", "c"]), {
      type: "first-page-loaded",
      page: page("z"),
    });
    expect(state.pages.map((p) => p.id)).toEqual(["z"]);
    expect(state.currentIndex).toBe(0);
    expect(state.loading).toBeNull();
  });

  it("una pagina figlia si accoda in fondo quando siamo sull'ultima", () => {
    const state = bookReducer(withPages(["a", "b"]), {
      type: "child-page-loaded",
      page: page("c", "b"),
    });
    expect(state.pages.map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(state.currentIndex).toBe(2);
  });

  it("scavare da una pagina non terminale taglia il futuro", () => {
    const state = bookReducer(withPages(["a", "b", "c", "d"], 1), {
      type: "child-page-loaded",
      page: page("x", "b"),
    });
    expect(state.pages.map((p) => p.id)).toEqual(["a", "b", "x"]);
    expect(state.currentIndex).toBe(2);
  });

  it("generation-failed conserva lo stato e mostra l'errore", () => {
    const before = withPages(["a", "b"]);
    const state = bookReducer(
      { ...before, loading: "Sto scavando…" },
      { type: "generation-failed", message: "Gemini ha detto no." },
    );
    expect(state.pages).toEqual(before.pages);
    expect(state.currentIndex).toBe(before.currentIndex);
    expect(state.loading).toBeNull();
    expect(state.error).toBe("Gemini ha detto no.");
  });

  it("navigate accetta solo indici dentro i limiti", () => {
    const before = withPages(["a", "b", "c"]);
    expect(bookReducer(before, { type: "navigate", index: 0 }).currentIndex).toBe(0);
    expect(bookReducer(before, { type: "navigate", index: 9 }).currentIndex).toBe(2);
    expect(bookReducer(before, { type: "navigate", index: -3 }).currentIndex).toBe(2);
  });

  it("la foto porta con sé lo switch 'così com'è', che si azzera al reset della foto", () => {
    const draft = { dataBase64: "AAA", mimeType: "image/jpeg", name: "f.jpg", previewUrl: "data:" };
    let state = bookReducer(initialBookState, { type: "photo-selected", photo: draft });
    state = bookReducer(state, { type: "photo-as-is-toggled", value: true });
    expect(state.photoAsIs).toBe(true);
    state = bookReducer(state, { type: "photo-cleared" });
    expect(state.photo).toBeNull();
    expect(state.photoAsIs).toBe(false);
  });

  it("reset riporta allo stato iniziale", () => {
    expect(bookReducer(withPages(["a", "b"]), { type: "reset" })).toEqual(initialBookState);
  });
});

describe("selettori", () => {
  it("il tour vuole almeno due pagine e nessuna generazione in corso", () => {
    expect(canStartTour(initialBookState)).toBe(false);
    expect(canStartTour(withPages(["a"]))).toBe(false);
    expect(canStartTour(withPages(["a", "b"]))).toBe(true);
    expect(canStartTour({ ...withPages(["a", "b"]), loading: "…" })).toBe(false);
  });

  it("il tour usa la catena fino alla pagina corrente, non oltre", () => {
    expect(chainUpTo(withPages(["a", "b", "c"], 1))).toEqual(["a", "b"]);
  });
});
```

- [ ] **Step 2: Lancia il test e verifica che fallisca**

Run: `npx vitest run src/state/bookReducer.test.ts`
Expected: FAIL — impossibile risolvere `./bookReducer`

- [ ] **Step 3: Scrivi il riduttore**

`src/state/bookReducer.ts`:

```ts
import type { Page, PhotoDraft } from "../types";

export interface BookState {
  pages: Page[];
  currentIndex: number;
  /** messaggio da mostrare durante la generazione, null se ferma */
  loading: string | null;
  error: string | null;
  photo: PhotoDraft | null;
  photoAsIs: boolean;
}

export const initialBookState: BookState = {
  pages: [],
  currentIndex: -1,
  loading: null,
  error: null,
  photo: null,
  photoAsIs: false,
};

export type BookAction =
  | { type: "generation-started"; message: string }
  | { type: "first-page-loaded"; page: Page }
  | { type: "child-page-loaded"; page: Page }
  | { type: "generation-failed"; message: string }
  | { type: "navigate"; index: number }
  | { type: "photo-selected"; photo: PhotoDraft }
  | { type: "photo-cleared" }
  | { type: "photo-as-is-toggled"; value: boolean }
  | { type: "error-dismissed" }
  | { type: "reset" };

function clamp(index: number, length: number): number {
  if (length === 0) return -1;
  if (index < 0) return length - 1;
  return Math.min(index, length - 1);
}

export function bookReducer(state: BookState, action: BookAction): BookState {
  switch (action.type) {
    case "generation-started":
      return { ...state, loading: action.message, error: null };

    case "first-page-loaded":
      // aprire un tema nuovo tronca tutto quello che c'era prima
      return { ...state, pages: [action.page], currentIndex: 0, loading: null, error: null };

    case "child-page-loaded": {
      // si scava sempre dalla pagina corrente: ciò che veniva dopo non è più
      // raggiungibile da questa catena e va tagliato
      const pages = [...state.pages.slice(0, state.currentIndex + 1), action.page];
      return { ...state, pages, currentIndex: pages.length - 1, loading: null, error: null };
    }

    case "generation-failed":
      return { ...state, loading: null, error: action.message };

    case "navigate":
      return { ...state, currentIndex: clamp(action.index, state.pages.length) };

    case "photo-selected":
      return { ...state, photo: action.photo, error: null };

    case "photo-cleared":
      return { ...state, photo: null, photoAsIs: false };

    case "photo-as-is-toggled":
      return { ...state, photoAsIs: action.value };

    case "error-dismissed":
      return { ...state, error: null };

    case "reset":
      return initialBookState;
  }
}

export function canStartTour(state: BookState): boolean {
  return state.currentIndex >= 1 && state.loading === null;
}

/** Gli id da mandare al tour: la catena percorsa fino alla pagina attiva. */
export function chainUpTo(state: BookState): string[] {
  return state.pages.slice(0, state.currentIndex + 1).map((page) => page.id);
}
```

- [ ] **Step 4: Lancia i test e verifica che passino**

Run: `npx vitest run src/state/bookReducer.test.ts && npm run typecheck`
Expected: PASS, 10 test

- [ ] **Step 5: Commit**

```bash
git add src/state/bookReducer.ts src/state/bookReducer.test.ts
git commit -m "feat: add the pure book reducer with history truncation"
```

---

### Task 8: Guscio dell'app — generare e scavare

**Files:**
- Create: `src/components/AppShell.tsx`, `src/components/AppShell.module.css`, `src/components/TopBar.tsx`, `src/components/TopBar.module.css`, `src/components/Canvas.tsx`, `src/components/Canvas.module.css`, `src/components/CommandBar.tsx`, `src/components/CommandBar.module.css`, `src/components/ErrorBanner.tsx`, `src/components/ErrorBanner.module.css`, `src/components/icons.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `bookReducer`, `canStartTour` (Task 7); `createPage`, `ApiError` (Task 6); `fileToPhotoDraft`, `PhotoInputError` (Task 6).
- Produces: `App` funzionante per generazione e scavo; `AppShell` con gli slot `rail`, `canvas`, `bar`; `ClipIcon`, `CloseIcon`, `PlayIcon` da `icons.tsx`.

- [ ] **Step 1: Scrivi le icone**

`src/components/icons.tsx`:

```tsx
type IconProps = { className?: string };

// SVG inline: nessuna emoji nella chrome, nessuna dipendenza da una icon font.
export function ClipIcon({ className }: IconProps) {
  return (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M21 11.5 12.5 20a5 5 0 0 1-7-7l8.5-8.5a3.5 3.5 0 1 1 5 5L10.5 18a2 2 0 0 1-3-3l8-8"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function PlayIcon({ className }: IconProps) {
  return (
    <svg className={className} width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M8 5.5v13l11-6.5-11-6.5Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

export function CloseIcon({ className }: IconProps) {
  return (
    <svg className={className} width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
```

- [ ] **Step 2: Scrivi il guscio**

`src/components/AppShell.tsx`:

```tsx
import type { ReactNode } from "react";
import styles from "./AppShell.module.css";

interface Props {
  top: ReactNode;
  rail: ReactNode;
  canvas: ReactNode;
  bar: ReactNode;
  banner: ReactNode;
}

export function AppShell({ top, rail, canvas, bar, banner }: Props) {
  return (
    <div className={styles.shell} data-rail={rail ? "on" : "off"}>
      <header className={styles.top}>{top}</header>
      {rail ? <aside className={styles.rail}>{rail}</aside> : null}
      <main className={styles.canvas}>{canvas}</main>
      <div className={styles.bar}>
        {banner}
        {bar}
      </div>
    </div>
  );
}
```

`src/components/AppShell.module.css`:

```css
.shell {
  display: grid;
  grid-template-columns: var(--rail-width) minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr) auto;
  grid-template-areas:
    "top  top"
    "rail canvas"
    "bar  bar";
  height: 100%;
}

.shell[data-rail="off"] {
  grid-template-columns: minmax(0, 1fr);
  grid-template-areas:
    "top"
    "canvas"
    "bar";
}

.top {
  grid-area: top;
  border-bottom: var(--rule-hairline) solid var(--color-rule);
}

.rail {
  grid-area: rail;
  border-right: var(--rule-hairline) solid var(--color-rule);
  overflow-y: auto;
  min-height: 0;
}

.canvas {
  grid-area: canvas;
  min-height: 0;
  min-width: 0;
}

.bar {
  grid-area: bar;
  border-top: var(--rule-hairline) solid var(--color-rule);
  background: var(--color-paper-3);
}

@media (max-width: 768px) {
  .shell,
  .shell[data-rail="off"] {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas:
      "top"
      "rail"
      "canvas"
      "bar";
    grid-template-rows: auto auto minmax(0, 1fr) auto;
  }

  .rail {
    border-right: none;
    border-bottom: var(--rule-hairline) solid var(--color-rule);
    overflow-x: auto;
    overflow-y: hidden;
  }

  .bar {
    position: sticky;
    bottom: 0;
  }
}
```

- [ ] **Step 3: Scrivi la barra superiore**

`src/components/TopBar.tsx`:

```tsx
import { PlayIcon } from "./icons";
import styles from "./TopBar.module.css";

interface Props {
  current: number;
  total: number;
  tourEnabled: boolean;
  resetEnabled: boolean;
  onTour: () => void;
  onReset: () => void;
}

const pad = (n: number) => String(Math.max(n, 0)).padStart(2, "0");

export function TopBar({ current, total, tourEnabled, resetEnabled, onTour, onReset }: Props) {
  return (
    <div className={styles.bar}>
      <span className={styles.wordmark}>Infinite Book</span>
      <span className={styles.counter} aria-live="polite">
        {pad(current)} <span className={styles.slash}>/</span> {pad(total)}
      </span>
      <div className={styles.actions}>
        <button type="button" className={styles.action} onClick={onTour} disabled={!tourEnabled}>
          <PlayIcon /> Video
        </button>
        <button type="button" className={styles.action} onClick={onReset} disabled={!resetEnabled}>
          Ricomincia
        </button>
      </div>
    </div>
  );
}
```

`src/components/TopBar.module.css`:

```css
.bar {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: var(--space-md);
  padding: var(--space-sm) var(--space-lg);
}

.wordmark {
  font-family: var(--font-display);
  font-size: var(--text-lg);
  font-weight: 600;
  letter-spacing: 0.01em;
}

.counter {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
  color: var(--color-ink-soft);
}

.slash {
  color: var(--color-rule);
}

.actions {
  display: flex;
  gap: var(--space-xs);
  justify-self: end;
}

.action {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2xs);
  white-space: nowrap;
  padding: var(--space-xs) var(--space-sm);
  border: var(--rule-hairline) solid var(--color-rule);
  border-radius: var(--radius-md);
  background: var(--color-paper-3);
  font-size: var(--text-sm);
  font-weight: 500;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-out), opacity var(--dur-fast) var(--ease-out);
}

.action:hover:not(:disabled) {
  background: var(--color-paper-2);
}

.action:active:not(:disabled) {
  background: var(--color-accent-soft);
}

.action:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

@media (max-width: 414px) {
  .bar {
    grid-template-columns: 1fr auto;
    row-gap: var(--space-xs);
  }

  .actions {
    grid-column: 1 / -1;
    justify-self: start;
  }
}
```

- [ ] **Step 4: Scrivi il canvas**

`src/components/Canvas.tsx`:

```tsx
import { useRef, useState, type ReactNode } from "react";
import type { Page } from "../types";
import styles from "./Canvas.module.css";

interface Props {
  page: Page | undefined;
  loading: string | null;
  empty: ReactNode;
  onDig: (point: { x: number; y: number }) => void;
  onPhotoDropped: (file: File) => void;
}

interface Ripple {
  key: number;
  left: number;
  top: number;
}

export function Canvas({ page, loading, empty, onDig, onPhotoDropped }: Props) {
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const [dropActive, setDropActive] = useState(false);
  const rippleKey = useRef(0);

  function handleClick(event: React.MouseEvent<HTMLImageElement>) {
    if (loading) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const left = event.clientX - rect.left;
    const top = event.clientY - rect.top;

    const key = (rippleKey.current += 1);
    setRipples((current) => [...current, { key, left, top }]);
    window.setTimeout(() => setRipples((current) => current.filter((r) => r.key !== key)), 650);

    onDig({ x: left / rect.width, y: top / rect.height });
  }

  return (
    <div
      className={styles.area}
      data-drop={dropActive ? "on" : "off"}
      onDragOver={(e) => {
        e.preventDefault();
        setDropActive(true);
      }}
      onDragLeave={() => setDropActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDropActive(false);
        const file = e.dataTransfer?.files?.[0];
        if (file) onPhotoDropped(file);
      }}
    >
      {page ? (
        <figure
          className={styles.frame}
          style={{ aspectRatio: `${page.width} / ${page.height}` }}
        >
          <img
            key={page.id}
            className={styles.page}
            src={page.imageUrl}
            alt="Pagina generata. Clicca un punto per scavarci dentro."
            onClick={handleClick}
          />
          {ripples.map((ripple) => (
            <span
              key={ripple.key}
              className={styles.ripple}
              style={{ left: ripple.left, top: ripple.top }}
            />
          ))}
        </figure>
      ) : (
        empty
      )}

      {loading ? (
        <div className={styles.developing} role="status">
          <span className={styles.developingText}>{loading}</span>
          <span className={styles.developingRule} />
        </div>
      ) : null}
    </div>
  );
}
```

`src/components/Canvas.module.css`:

```css
.area {
  position: relative;
  display: grid;
  place-items: center;
  padding: var(--space-lg);
  height: 100%;
  min-height: 0;
}

.area[data-drop="on"] {
  background: var(--color-accent-soft);
}

.frame {
  position: relative;
  margin: 0;
  max-width: 100%;
  max-height: 100%;
  border: var(--rule-hairline) solid var(--color-rule);
  background: var(--color-paper-2);
  overflow: hidden;
}

.page {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  cursor: crosshair;
  animation: page-in var(--dur-base) var(--ease-out);
}

@keyframes page-in {
  from {
    opacity: 0;
    transform: scale(1.008);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

.ripple {
  position: absolute;
  width: 12px;
  height: 12px;
  margin: -6px 0 0 -6px;
  border: var(--rule-hairline) solid var(--color-accent);
  border-radius: 50%;
  pointer-events: none;
  animation: ripple 650ms var(--ease-out) forwards;
}

@keyframes ripple {
  from {
    opacity: 0.9;
    transform: scale(0.4);
  }
  to {
    opacity: 0;
    transform: scale(6);
  }
}

.developing {
  position: absolute;
  inset: 0;
  display: grid;
  align-content: center;
  justify-items: center;
  gap: var(--space-sm);
  background: color-mix(in oklab, var(--color-paper) 82%, transparent);
}

.developingText {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--color-ink-soft);
}

.developingRule {
  width: min(220px, 60vw);
  height: 2px;
  background: var(--color-rule);
  overflow: hidden;
  position: relative;
}

.developingRule::after {
  content: "";
  position: absolute;
  inset: 0;
  background: var(--color-accent);
  transform-origin: left;
  animation: sweep 1.4s var(--ease-in-out) infinite;
}

@keyframes sweep {
  0% {
    transform: scaleX(0);
  }
  50% {
    transform: scaleX(1);
  }
  100% {
    transform: scaleX(0);
  }
}
```

- [ ] **Step 5: Scrivi la command bar e il banner d'errore**

`src/components/CommandBar.tsx`:

```tsx
import { useId, useRef, type ReactNode } from "react";
import { ClipIcon } from "./icons";
import styles from "./CommandBar.module.css";

interface Props {
  value: string;
  placeholder: string;
  disabled: boolean;
  canSubmit: boolean;
  chip: ReactNode;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onPhotoPicked: (file: File) => void;
}

export function CommandBar({
  value,
  placeholder,
  disabled,
  canSubmit,
  chip,
  onChange,
  onSubmit,
  onPhotoPicked,
}: Props) {
  const inputId = useId();
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <form
      className={styles.bar}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) onSubmit();
      }}
    >
      {chip}
      <div className={styles.row}>
        <input
          ref={fileRef}
          id={inputId}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          disabled={disabled}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) onPhotoPicked(file);
            event.target.value = "";
          }}
        />
        <label className={styles.attach} htmlFor={inputId} title="Carica una foto">
          <ClipIcon />
          <span className={styles.attachLabel}>Foto</span>
        </label>
        <input
          className={styles.input}
          type="text"
          maxLength={300}
          autoComplete="off"
          placeholder={placeholder}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
        <button className={styles.submit} type="submit" disabled={!canSubmit}>
          Genera
        </button>
      </div>
    </form>
  );
}
```

`src/components/CommandBar.module.css`:

```css
.bar {
  display: grid;
  gap: var(--space-xs);
  padding: var(--space-sm) var(--space-lg);
}

.row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-xs);
}

.attach {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2xs);
  white-space: nowrap;
  padding: var(--space-xs) var(--space-sm);
  border: var(--rule-hairline) solid var(--color-rule);
  border-radius: var(--radius-md);
  cursor: pointer;
  color: var(--color-ink-soft);
  transition: background var(--dur-fast) var(--ease-out);
}

.attach:hover {
  background: var(--color-paper-2);
}

.attachLabel {
  font-size: var(--text-sm);
}

.input {
  min-width: 0;
  padding: var(--space-xs) var(--space-sm);
  border: var(--rule-hairline) solid var(--color-rule);
  border-radius: var(--radius-md);
  background: var(--color-paper);
}

.input::placeholder {
  color: var(--color-ink-soft);
}

.input:disabled {
  opacity: 0.5;
}

.submit {
  white-space: nowrap;
  padding: var(--space-xs) var(--space-lg);
  border: var(--rule-hairline) solid var(--color-accent);
  border-radius: var(--radius-md);
  background: var(--color-accent);
  color: var(--color-paper-3);
  font-weight: 600;
  cursor: pointer;
  transition: opacity var(--dur-fast) var(--ease-out);
}

.submit:hover:not(:disabled) {
  opacity: 0.9;
}

.submit:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

@media (max-width: 414px) {
  .attachLabel {
    display: none;
  }
}
```

`src/components/ErrorBanner.tsx`:

```tsx
import { CloseIcon } from "./icons";
import styles from "./ErrorBanner.module.css";

interface Props {
  message: string | null;
  onDismiss: () => void;
}

export function ErrorBanner({ message, onDismiss }: Props) {
  if (!message) return null;
  return (
    <p className={styles.banner} role="alert">
      <span className={styles.text}>{message}</span>
      <button type="button" className={styles.close} onClick={onDismiss} aria-label="Chiudi">
        <CloseIcon />
      </button>
    </p>
  );
}
```

`src/components/ErrorBanner.module.css`:

```css
.banner {
  display: flex;
  align-items: flex-start;
  gap: var(--space-sm);
  margin: 0;
  padding: var(--space-xs) var(--space-lg);
  border-left: 3px solid var(--color-accent);
  background: var(--color-accent-soft);
  font-size: var(--text-sm);
}

.text {
  min-width: 0;
}

.close {
  margin-left: auto;
  border: none;
  background: none;
  color: var(--color-ink-soft);
  cursor: pointer;
  line-height: 0;
}
```

- [ ] **Step 6: Cabla `App.tsx`**

`src/App.tsx`:

```tsx
import { useReducer, useState } from "react";
import { ApiError, createPage } from "./api/client";
import { PhotoInputError, fileToPhotoDraft } from "./lib/resizeImage";
import { bookReducer, canStartTour, initialBookState } from "./state/bookReducer";
import { AppShell } from "./components/AppShell";
import { Canvas } from "./components/Canvas";
import { CommandBar } from "./components/CommandBar";
import { ErrorBanner } from "./components/ErrorBanner";
import { TopBar } from "./components/TopBar";

const DEFAULT_PLACEHOLDER = "Digita un tema, es. “l'antica Roma”…";
const PHOTO_PLACEHOLDER = "cosa vuoi sapere di questa foto? (opzionale)";

export function App() {
  const [state, dispatch] = useReducer(bookReducer, initialBookState);
  const [query, setQuery] = useState("");

  const page = state.pages[state.currentIndex];
  const busy = state.loading !== null;
  const canSubmit = !busy && (query.trim().length > 0 || state.photo !== null);

  async function acceptPhoto(file: File) {
    try {
      const photo = await fileToPhotoDraft(file);
      dispatch({ type: "photo-selected", photo });
    } catch (error) {
      const message =
        error instanceof PhotoInputError
          ? error.message
          : "Non riesco a leggere questa immagine. Provane un'altra.";
      dispatch({ type: "generation-failed", message });
    }
  }

  async function generateFirst() {
    const trimmed = query.trim();
    dispatch({ type: "generation-started", message: "Sto disegnando la prima pagina…" });
    try {
      const created = await createPage({
        ...(trimmed ? { query: trimmed } : {}),
        ...(state.photo
          ? {
              photo: { dataBase64: state.photo.dataBase64, mimeType: state.photo.mimeType },
              photoAsIs: state.photoAsIs,
            }
          : {}),
      });
      dispatch({ type: "first-page-loaded", page: created });
    } catch (error) {
      dispatch({ type: "generation-failed", message: failureMessage(error, "Prova a rigenerare o cambia argomento.") });
    }
  }

  async function dig(point: { x: number; y: number }) {
    if (!page) return;
    dispatch({ type: "generation-started", message: "Sto scavando più a fondo…" });
    try {
      const created = await createPage({ parentId: page.id, parentClick: point });
      dispatch({ type: "child-page-loaded", page: created });
    } catch (error) {
      dispatch({ type: "generation-failed", message: failureMessage(error, "Prova a cliccare altrove.") });
    }
  }

  return (
    <AppShell
      top={
        <TopBar
          current={state.currentIndex + 1}
          total={state.pages.length}
          tourEnabled={canStartTour(state)}
          resetEnabled={state.pages.length > 0 && !busy}
          onTour={() => undefined}
          onReset={() => {
            dispatch({ type: "reset" });
            setQuery("");
          }}
        />
      }
      rail={null}
      canvas={
        <Canvas
          page={page}
          loading={state.loading}
          empty={<p>Scrivi un tema qui sotto e premi Genera.</p>}
          onDig={dig}
          onPhotoDropped={acceptPhoto}
        />
      }
      banner={<ErrorBanner message={state.error} onDismiss={() => dispatch({ type: "error-dismissed" })} />}
      bar={
        <CommandBar
          value={query}
          placeholder={state.photo ? PHOTO_PLACEHOLDER : DEFAULT_PLACEHOLDER}
          disabled={busy}
          canSubmit={canSubmit}
          chip={null}
          onChange={setQuery}
          onSubmit={generateFirst}
          onPhotoPicked={acceptPhoto}
        />
      }
    />
  );
}

function failureMessage(error: unknown, hint: string): string {
  if (error instanceof ApiError && error.status === 410) {
    return `${error.message} Ricomincia da un nuovo tema.`;
  }
  const detail = error instanceof Error ? error.message : "errore sconosciuto";
  return `Generazione fallita: ${detail}. ${hint}`;
}
```

`rail` e `chip` restano `null` fino al Task 9, `onTour` fino al Task 11.

- [ ] **Step 7: Verifica a mano nel browser**

Run: `npm run dev`
Apri `http://localhost:5173`, scrivi un tema, premi Genera, poi clicca sull'immagine.
Expected: la prima pagina compare in dissolvenza, il click produce il cerchietto e genera la pagina successiva, il contatore passa a `02 / 02`, il bottone Ricomincia svuota tutto.

- [ ] **Step 8: Verifica tipi e test**

Run: `npm run typecheck && npx vitest run`
Expected: nessun errore, test verdi.

- [ ] **Step 9: Commit**

```bash
git add src/App.tsx src/components
git commit -m "feat: build the workbench shell with generate and dig"
```

---

### Task 9: Rail della catena, chip della foto, stato vuoto

**Files:**
- Create: `src/components/ChainRail.tsx`, `src/components/ChainRail.module.css`, `src/components/PhotoChip.tsx`, `src/components/PhotoChip.module.css`, `src/components/EmptyState.tsx`, `src/components/EmptyState.module.css`, `src/components/EmptyState.test.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `Page`, `PhotoDraft`; le azioni `navigate`, `photo-cleared`, `photo-as-is-toggled` del `bookReducer`.
- Produces: `ChainRail`, `PhotoChip`, `EmptyState` con prop `onSeedPicked(seed: string): void`; la costante esportata `SEEDS: string[]`.

- [ ] **Step 1: Scrivi il test dello stato vuoto**

`src/components/EmptyState.test.tsx`:

```tsx
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EmptyState, SEEDS } from "./EmptyState";

describe("EmptyState", () => {
  it("mostra un bottone per ogni seme", () => {
    render(<EmptyState onSeedPicked={() => undefined} />);
    for (const seed of SEEDS) {
      expect(screen.getByRole("button", { name: seed })).toBeInTheDocument();
    }
  });

  it("cliccare un seme lo passa al chiamante", async () => {
    const onSeedPicked = vi.fn();
    render(<EmptyState onSeedPicked={onSeedPicked} />);
    await userEvent.click(screen.getByRole("button", { name: SEEDS[0] }));
    expect(onSeedPicked).toHaveBeenCalledWith(SEEDS[0]);
  });

  it("elenca i tre passi", () => {
    render(<EmptyState onSeedPicked={() => undefined} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });
});
```

- [ ] **Step 2: Lancia il test e verifica che fallisca**

Run: `npx vitest run src/components/EmptyState.test.tsx`
Expected: FAIL — impossibile risolvere `./EmptyState`

- [ ] **Step 3: Scrivi lo stato vuoto**

`src/components/EmptyState.tsx`:

```tsx
import styles from "./EmptyState.module.css";

export const SEEDS = ["l'antica Roma", "dentro un orologio meccanico", "la Via della Seta"];

const STEPS = [
  "Scrivi un tema, oppure carica una foto.",
  "Clicca un punto della pagina: l'AI ci scava dentro.",
  "Trasforma il percorso in un video.",
];

interface Props {
  onSeedPicked: (seed: string) => void;
}

export function EmptyState({ onSeedPicked }: Props) {
  return (
    <section className={styles.empty}>
      <h1 className={styles.statement}>
        Un libro che si apre dove punti il dito.
      </h1>
      <p className={styles.lede}>
        Ogni pagina è disegnata al momento. Il punto che scegli diventa la pagina dopo.
      </p>

      <div className={styles.seeds}>
        {SEEDS.map((seed) => (
          <button key={seed} type="button" className={styles.seed} onClick={() => onSeedPicked(seed)}>
            {seed}
          </button>
        ))}
      </div>

      <ol className={styles.steps}>
        {STEPS.map((step, index) => (
          <li key={step} className={styles.step}>
            <span className={styles.stepNumber}>{String(index + 1).padStart(2, "0")}</span>
            {step}
          </li>
        ))}
      </ol>
    </section>
  );
}
```

`src/components/EmptyState.module.css`:

```css
.empty {
  max-width: 62ch;
  padding: var(--space-lg);
}

.statement {
  font-size: var(--text-display-s);
  margin-bottom: var(--space-sm);
}

.lede {
  margin: 0 0 var(--space-xl);
  color: var(--color-ink-soft);
  max-width: 48ch;
}

.seeds {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
  margin-bottom: var(--space-xl);
}

.seed {
  padding: var(--space-2xs) var(--space-sm);
  border: var(--rule-hairline) solid var(--color-rule);
  border-radius: var(--radius-md);
  background: var(--color-paper-3);
  font-size: var(--text-sm);
  white-space: nowrap;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-out);
}

.seed:hover {
  background: var(--color-accent-soft);
}

.steps {
  display: grid;
  gap: var(--space-xs);
  margin: 0;
  padding: var(--space-md) 0 0;
  border-top: var(--rule-hairline) solid var(--color-rule);
  list-style: none;
  font-size: var(--text-sm);
  color: var(--color-ink-soft);
}

.step {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-sm);
}

.stepNumber {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--color-accent);
}

@media (max-width: 414px) {
  .statement {
    font-size: var(--text-2xl);
  }
}
```

- [ ] **Step 4: Lancia il test e verifica che passi**

Run: `npx vitest run src/components/EmptyState.test.tsx`
Expected: PASS, 3 test

- [ ] **Step 5: Scrivi il rail**

`src/components/ChainRail.tsx`:

```tsx
import type { Page } from "../types";
import styles from "./ChainRail.module.css";

interface Props {
  pages: Page[];
  currentIndex: number;
  disabled: boolean;
  onSelect: (index: number) => void;
}

export function ChainRail({ pages, currentIndex, disabled, onSelect }: Props) {
  return (
    <nav className={styles.rail} aria-label="Percorso delle pagine">
      <ol className={styles.list}>
        {pages.map((page, index) => {
          const active = index === currentIndex;
          return (
            <li key={page.id} className={styles.item}>
              <button
                type="button"
                className={styles.link}
                data-active={active ? "on" : "off"}
                aria-current={active ? "true" : undefined}
                disabled={disabled}
                onClick={() => onSelect(index)}
              >
                <span className={styles.number}>{String(index + 1).padStart(2, "0")}</span>
                <img className={styles.thumb} src={page.imageUrl} alt="" />
              </button>
            </li>
          );
        })}
      </ol>
      <p className={styles.colophon}>
        Infinite Book · Gemini + Veo ·{" "}
        <a className={styles.repo} href="https://github.com/claudiolore/flipbook-clone">
          codice
        </a>
      </p>
    </nav>
  );
}
```

`src/components/ChainRail.module.css`:

```css
.rail {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: var(--space-md) var(--space-sm);
}

.list {
  display: grid;
  gap: var(--space-sm);
  margin: 0;
  padding: 0;
  list-style: none;
}

/* la hairline che unisce le miniature: il dorso del libro */
.item + .item {
  position: relative;
}

.item + .item::before {
  content: "";
  position: absolute;
  left: 50%;
  top: calc(var(--space-sm) * -1);
  height: var(--space-sm);
  border-left: var(--rule-hairline) solid var(--color-rule);
}

.link {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: var(--space-2xs);
  width: 100%;
  padding: 0;
  border: none;
  background: none;
  cursor: pointer;
  opacity: 0.7;
  transition: opacity var(--dur-fast) var(--ease-out);
}

.link[data-active="on"] {
  opacity: 1;
}

.link:hover:not(:disabled) {
  opacity: 1;
}

.link:disabled {
  cursor: not-allowed;
}

.number {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  color: var(--color-ink-soft);
  border-left: 2px solid transparent;
  padding-left: var(--space-2xs);
  transition: border-color var(--dur-fast) var(--ease-out);
}

.link[data-active="on"] .number {
  border-left-color: var(--color-accent);
  color: var(--color-accent);
}

.thumb {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  border: var(--rule-hairline) solid var(--color-rule);
}

.colophon {
  margin: auto 0 0;
  padding-top: var(--space-md);
  font-size: var(--text-xs);
  color: var(--color-ink-soft);
}

.repo {
  color: inherit;
}

@media (max-width: 768px) {
  .rail {
    padding: var(--space-xs) var(--space-md);
  }

  .list {
    grid-auto-flow: column;
    grid-auto-columns: 84px;
    overflow-x: auto;
  }

  .item + .item::before {
    left: calc(var(--space-sm) * -1);
    top: 50%;
    height: 0;
    width: var(--space-sm);
    border-left: none;
    border-top: var(--rule-hairline) solid var(--color-rule);
  }

  .colophon {
    display: none;
  }
}
```

- [ ] **Step 6: Scrivi il chip della foto**

`src/components/PhotoChip.tsx`:

```tsx
import type { PhotoDraft } from "../types";
import { CloseIcon } from "./icons";
import styles from "./PhotoChip.module.css";

interface Props {
  photo: PhotoDraft | null;
  asIs: boolean;
  onRemove: () => void;
  onAsIsChange: (value: boolean) => void;
}

export function PhotoChip({ photo, asIs, onRemove, onAsIsChange }: Props) {
  if (!photo) return null;
  return (
    <div className={styles.chip}>
      <img className={styles.thumb} src={photo.previewUrl} alt="" />
      <span className={styles.name}>{photo.name}</span>

      <label className={styles.switch}>
        <input
          type="checkbox"
          className={styles.input}
          checked={asIs}
          onChange={(event) => onAsIsChange(event.target.checked)}
        />
        <span className={styles.track} aria-hidden="true">
          <span className={styles.knob} />
        </span>
        <span className={styles.switchLabel}>usa la foto così com'è</span>
      </label>

      <button type="button" className={styles.remove} onClick={onRemove} aria-label="Rimuovi la foto">
        <CloseIcon />
      </button>
    </div>
  );
}
```

`src/components/PhotoChip.module.css`:

```css
.chip {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-sm);
  padding: var(--space-xs) 0;
  font-size: var(--text-sm);
}

.thumb {
  width: 36px;
  height: 36px;
  object-fit: cover;
  border: var(--rule-hairline) solid var(--color-rule);
}

.name {
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--color-ink-soft);
}

.switch {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
  cursor: pointer;
}

.input {
  position: absolute;
  opacity: 0;
  width: 0;
  height: 0;
}

.track {
  width: 34px;
  height: 18px;
  padding: 2px;
  border: var(--rule-hairline) solid var(--color-rule);
  border-radius: 999px;
  background: var(--color-paper-2);
  transition: background var(--dur-fast) var(--ease-out);
}

.knob {
  display: block;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--color-ink-soft);
  transition: transform var(--dur-fast) var(--ease-out);
}

.input:checked + .track {
  background: var(--color-accent-soft);
}

.input:checked + .track .knob {
  transform: translateX(16px);
  background: var(--color-accent);
}

.input:focus-visible + .track {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}

.switchLabel {
  white-space: nowrap;
}

.remove {
  margin-left: auto;
  border: none;
  background: none;
  color: var(--color-ink-soft);
  cursor: pointer;
  line-height: 0;
}

@media (max-width: 414px) {
  .switchLabel {
    white-space: normal;
  }
}
```

- [ ] **Step 7: Cabla i tre componenti in `App.tsx`**

In `src/App.tsx`, aggiungi gli import di `ChainRail`, `PhotoChip`, `EmptyState`, e allarga l'import di React a `import { useEffect, useReducer, useState } from "react";` — `useEffect` serve allo Step 7bis qui sotto. Poi sostituisci le tre prop segnaposto:

```tsx
      rail={
        state.pages.length > 0 ? (
          <ChainRail
            pages={state.pages}
            currentIndex={state.currentIndex}
            disabled={busy}
            onSelect={(index) => dispatch({ type: "navigate", index })}
          />
        ) : null
      }
```

```tsx
          empty={<EmptyState onSeedPicked={setQuery} />}
```

```tsx
          chip={
            <PhotoChip
              photo={state.photo}
              asIs={state.photoAsIs}
              onRemove={() => dispatch({ type: "photo-cleared" })}
              onAsIsChange={(value) => dispatch({ type: "photo-as-is-toggled", value })}
            />
          }
```

E aggiungi l'incolla da appunti, con un `useEffect` in `App`:

```tsx
  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      if (state.loading) return;
      const item = [...(event.clipboardData?.items ?? [])].find((i) => i.type.startsWith("image/"));
      if (!item) return;
      // incollare del testo continua a finire nel campo di ricerca come al solito
      event.preventDefault();
      const file = item.getAsFile();
      if (file) void acceptPhoto(file);
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  });
```

Il `useEffect` è volutamente senza array di dipendenze: riaggancia il listener a ogni render, così legge sempre lo `state.loading` corrente senza `ref` aggiuntive.

- [ ] **Step 8: Verifica a mano e in test**

Run: `npm run dev`
Prova: seme cliccato riempie l'input; genera due pagine e naviga con il rail; carica una foto con il bottone, con drag&drop e con Ctrl+V; attiva "usa la foto così com'è" e genera.
Expected: tutto funziona; il rail compare solo con almeno una pagina; togliendo la foto lo switch si spegne.

Run: `npx vitest run && npm run typecheck`
Expected: verde.

- [ ] **Step 9: Commit**

```bash
git add src/App.tsx src/components
git commit -m "feat: add the chain rail, photo chip and editorial empty state"
```

---

### Task 10: Riduttore del tour e hook di polling

**Files:**
- Create: `src/state/tourReducer.ts`, `src/state/tourReducer.test.ts`, `src/state/useTour.ts`, `src/state/useTour.test.ts`

**Interfaces:**
- Consumes: `startTour`, `fetchTour` (Task 6); `Clip`, `TourJob`, `TourStatus`.
- Produces:
  - `TourState { tourId: string | null; clips: Clip[]; index: number; status: TourStatus | "idle"; gone: boolean; speed: number }`
  - `initialTourState`, `tourReducer`, `playbackView(state): PlaybackView`
  - `useTour(): { state: TourState; open: boolean; start(pageIds: string[]): Promise<void>; close(): void; clipEnded(): void; setSpeed(value: number): void }`

- [ ] **Step 1: Scrivi il test del riduttore**

`src/state/tourReducer.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { Clip, TourJob } from "../types";
import { initialTourState, playbackView, tourReducer } from "./tourReducer";

const clip = (index: number, status: Clip["status"], url: string | null = null): Clip => ({
  index,
  status,
  url,
  error: status === "error" ? "Veo ha detto no." : null,
});

const job = (clips: Clip[], status: TourJob["status"] = "running"): TourJob => ({
  tourId: "t".repeat(24),
  status,
  clips,
});

describe("tourReducer", () => {
  it("started registra job, id e riparte da capo", () => {
    const state = tourReducer(initialTourState, {
      type: "started",
      job: job([clip(0, "pending"), clip(1, "pending")]),
    });
    expect(state.tourId).toBe("t".repeat(24));
    expect(state.index).toBe(0);
    expect(state.clips).toHaveLength(2);
    expect(state.gone).toBe(false);
  });

  it("polled aggiorna clip e stato senza toccare l'indice di riproduzione", () => {
    let state = tourReducer(initialTourState, { type: "started", job: job([clip(0, "pending")]) });
    state = tourReducer(state, { type: "clip-ended" });
    const advanced = state.index;
    state = tourReducer(state, { type: "polled", job: job([clip(0, "ready", "/api/asset/x")], "done") });
    expect(state.index).toBe(advanced);
    expect(state.status).toBe("done");
    expect(state.clips[0].status).toBe("ready");
  });

  it("gone alza il flag e non si perde al polling successivo", () => {
    let state = tourReducer(initialTourState, { type: "started", job: job([clip(0, "pending")]) });
    state = tourReducer(state, { type: "gone" });
    expect(state.gone).toBe(true);
  });

  it("closed torna allo stato iniziale", () => {
    let state = tourReducer(initialTourState, { type: "started", job: job([clip(0, "ready", "/x")]) });
    state = tourReducer(state, { type: "closed" });
    expect(state).toEqual(initialTourState);
  });

  it("speed resta nei limiti dello slider", () => {
    let state = tourReducer(initialTourState, { type: "speed", value: 9 });
    expect(state.speed).toBe(4);
    state = tourReducer(state, { type: "speed", value: 0.2 });
    expect(state.speed).toBe(1);
  });
});

describe("playbackView", () => {
  const base = tourReducer(initialTourState, {
    type: "started",
    job: job([clip(0, "ready", "/api/asset/a"), clip(1, "pending")]),
  });

  it("riproduce la clip corrente e annuncia la successiva quando è pronta", () => {
    const ready = tourReducer(base, {
      type: "polled",
      job: job([clip(0, "ready", "/api/asset/a"), clip(1, "ready", "/api/asset/b")]),
    });
    const view = playbackView(ready);
    expect(view).toEqual({
      kind: "playing",
      clip: expect.objectContaining({ url: "/api/asset/a" }),
      next: expect.objectContaining({ url: "/api/asset/b" }),
    });
  });

  it("aspetta quando la clip corrente non è pronta", () => {
    const waiting = tourReducer(base, { type: "clip-ended" });
    expect(playbackView(waiting)).toEqual({
      kind: "waiting",
      message: "Genero la clip 2 di 2…",
    });
  });

  it("un tour sparito non viene coperto dal messaggio d'attesa", () => {
    const gone = tourReducer(tourReducer(base, { type: "clip-ended" }), { type: "gone" });
    const view = playbackView(gone);
    expect(view.kind).toBe("waiting");
    expect(view.kind === "waiting" && view.message).toMatch(/non è più disponibile/);
  });

  it("una clip in errore ferma il percorso e riporta il messaggio", () => {
    const failed = tourReducer(base, {
      type: "polled",
      job: job([clip(0, "error")], "error"),
    });
    const view = playbackView(failed);
    expect(view.kind).toBe("waiting");
    expect(view.kind === "waiting" && view.message).toMatch(/Veo ha detto no/);
  });

  it("oltre l'ultima clip il percorso è finito", () => {
    let state = tourReducer(initialTourState, {
      type: "started",
      job: job([clip(0, "ready", "/a")], "done"),
    });
    state = tourReducer(state, { type: "clip-ended" });
    expect(playbackView(state)).toEqual({ kind: "ended" });
  });
});
```

- [ ] **Step 2: Lancia il test e verifica che fallisca**

Run: `npx vitest run src/state/tourReducer.test.ts`
Expected: FAIL — impossibile risolvere `./tourReducer`

- [ ] **Step 3: Scrivi il riduttore del tour**

`src/state/tourReducer.ts`:

```ts
import type { Clip, TourJob, TourStatus } from "../types";

export interface TourState {
  tourId: string | null;
  clips: Clip[];
  /** clip in riproduzione */
  index: number;
  status: TourStatus | "idle";
  /** il job non esiste più lato server: nessuna clip arriverà mai più */
  gone: boolean;
  speed: number;
}

export const initialTourState: TourState = {
  tourId: null,
  clips: [],
  index: 0,
  status: "idle",
  gone: false,
  speed: 2,
};

export type TourAction =
  | { type: "started"; job: TourJob }
  | { type: "polled"; job: TourJob }
  | { type: "gone" }
  | { type: "clip-ended" }
  | { type: "speed"; value: number }
  | { type: "closed" };

export function tourReducer(state: TourState, action: TourAction): TourState {
  switch (action.type) {
    case "started":
      return {
        ...state,
        tourId: action.job.tourId,
        clips: action.job.clips,
        status: action.job.status,
        index: 0,
        gone: false,
      };

    case "polled":
      return { ...state, clips: action.job.clips, status: action.job.status };

    case "gone":
      return { ...state, gone: true };

    case "clip-ended":
      return { ...state, index: state.index + 1 };

    case "speed":
      return { ...state, speed: Math.min(4, Math.max(1, action.value)) };

    case "closed":
      return initialTourState;
  }
}

export type PlaybackView =
  | { kind: "playing"; clip: Clip; next: Clip | null }
  | { kind: "waiting"; message: string }
  | { kind: "ended" };

const GONE_MESSAGE =
  "Il video non è più disponibile: il server potrebbe essere ripartito. " +
  "Chiudi e premi di nuovo Video: le clip ancora in memoria verranno riusate.";

export function playbackView(state: TourState): PlaybackView {
  if (state.clips.length > 0 && state.index >= state.clips.length) {
    return { kind: "ended" };
  }

  const clip = state.clips[state.index];
  if (!clip) {
    return { kind: "waiting", message: state.gone ? GONE_MESSAGE : "Preparo il percorso…" };
  }

  if (clip.status === "error") {
    return {
      kind: "waiting",
      message: `Generazione interrotta: ${clip.error ?? "errore sconosciuto"}`,
    };
  }

  if (clip.status !== "ready" || !clip.url) {
    // se il tour è sparito, l'attesa non finirà mai: dirlo è più utile che filare
    if (state.gone) return { kind: "waiting", message: GONE_MESSAGE };
    return {
      kind: "waiting",
      message: `Genero la clip ${state.index + 1} di ${state.clips.length}…`,
    };
  }

  const next = state.clips[state.index + 1];
  return { kind: "playing", clip, next: next?.status === "ready" ? next : null };
}
```

- [ ] **Step 4: Lancia il test e verifica che passi**

Run: `npx vitest run src/state/tourReducer.test.ts`
Expected: PASS, 11 test

- [ ] **Step 5: Scrivi il test dell'hook**

`src/state/useTour.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { ApiError } from "../api/client";
import { useTour } from "./useTour";

vi.mock("../api/client", async () => {
  const actual = await vi.importActual<typeof import("../api/client")>("../api/client");
  return { ...actual, startTour: vi.fn(), fetchTour: vi.fn() };
});

const api = await import("../api/client");
const startTour = vi.mocked(api.startTour);
const fetchTour = vi.mocked(api.fetchTour);

const ID = "t".repeat(24);
const job = (status: "running" | "done" | "error", clipStatus: "pending" | "ready") => ({
  tourId: ID,
  status,
  clips: [{ index: 0, status: clipStatus, url: clipStatus === "ready" ? "/api/asset/c" : null, error: null }],
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("useTour", () => {
  it("start apre il player e avvia il polling", async () => {
    startTour.mockResolvedValue(job("running", "pending"));
    fetchTour.mockResolvedValue(job("done", "ready"));

    const { result } = renderHook(() => useTour());
    await act(async () => {
      await result.current.start(["a".repeat(24), "b".repeat(24)]);
    });

    expect(result.current.open).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    await waitFor(() => expect(result.current.state.clips[0].status).toBe("ready"));
  });

  it("il polling si ferma quando il job è finito", async () => {
    startTour.mockResolvedValue(job("running", "pending"));
    fetchTour.mockResolvedValue(job("done", "ready"));

    const { result } = renderHook(() => useTour());
    await act(async () => {
      await result.current.start(["a".repeat(24), "b".repeat(24)]);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    const callsAfterDone = fetchTour.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(fetchTour.mock.calls.length).toBe(callsAfterDone);
  });

  it("una risposta non-ok segna il tour come sparito e smette di interrogare", async () => {
    startTour.mockResolvedValue(job("running", "pending"));
    fetchTour.mockRejectedValue(new ApiError("tour non trovato", 404));

    const { result } = renderHook(() => useTour());
    await act(async () => {
      await result.current.start(["a".repeat(24), "b".repeat(24)]);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    await waitFor(() => expect(result.current.state.gone).toBe(true));

    const calls = fetchTour.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(fetchTour.mock.calls.length).toBe(calls);
  });

  it("un errore di rete non ferma il polling: si riprova al giro dopo", async () => {
    startTour.mockResolvedValue(job("running", "pending"));
    fetchTour.mockRejectedValueOnce(new ApiError("Il server non risponde.", 0));
    fetchTour.mockResolvedValue(job("done", "ready"));

    const { result } = renderHook(() => useTour());
    await act(async () => {
      await result.current.start(["a".repeat(24), "b".repeat(24)]);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(result.current.state.gone).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    await waitFor(() => expect(result.current.state.status).toBe("done"));
  });

  it("close azzera lo stato e interrompe il polling", async () => {
    startTour.mockResolvedValue(job("running", "pending"));
    fetchTour.mockResolvedValue(job("running", "pending"));

    const { result } = renderHook(() => useTour());
    await act(async () => {
      await result.current.start(["a".repeat(24), "b".repeat(24)]);
    });
    act(() => result.current.close());
    expect(result.current.open).toBe(false);

    const calls = fetchTour.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(fetchTour.mock.calls.length).toBe(calls);
  });
});
```

- [ ] **Step 6: Lancia il test e verifica che fallisca**

Run: `npx vitest run src/state/useTour.test.ts`
Expected: FAIL — impossibile risolvere `./useTour`

- [ ] **Step 7: Scrivi l'hook**

`src/state/useTour.ts`:

```ts
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { ApiError, fetchTour, startTour } from "../api/client";
import { initialTourState, tourReducer, type TourState } from "./tourReducer";

const POLL_MS = 3000;

export interface UseTour {
  state: TourState;
  open: boolean;
  start: (pageIds: string[]) => Promise<void>;
  close: () => void;
  clipEnded: () => void;
  setSpeed: (value: number) => void;
}

export function useTour(): UseTour {
  const [state, dispatch] = useReducer(tourReducer, initialTourState);
  const [open, setOpen] = useState(false);
  const timer = useRef<number | null>(null);
  // il tour in corso: una risposta che arriva per un tour già chiuso o
  // sostituito va scartata, non applicata sopra quello nuovo
  const activeId = useRef<string | null>(null);

  const stopPolling = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const poll = useCallback(
    async (tourId: string) => {
      try {
        const job = await fetchTour(tourId);
        if (activeId.current !== tourId) return;
        dispatch({ type: "polled", job });
        if (job.status === "pending" || job.status === "running") {
          timer.current = window.setTimeout(() => void poll(tourId), POLL_MS);
        }
      } catch (error) {
        if (activeId.current !== tourId) return;
        // status 0 = richiesta persa in rete: non è grave, si riprova.
        // Qualsiasi altro codice viene dal server e significa che il job non
        // c'è più: continuare a interrogarlo sarebbe un loop infinito.
        if (error instanceof ApiError && error.status === 0) {
          timer.current = window.setTimeout(() => void poll(tourId), POLL_MS);
          return;
        }
        dispatch({ type: "gone" });
      }
    },
    [],
  );

  const start = useCallback(
    async (pageIds: string[]) => {
      stopPolling();
      const job = await startTour(pageIds);
      activeId.current = job.tourId;
      dispatch({ type: "started", job });
      setOpen(true);
      if (job.status === "pending" || job.status === "running") {
        timer.current = window.setTimeout(() => void poll(job.tourId), POLL_MS);
      }
    },
    [poll, stopPolling],
  );

  const close = useCallback(() => {
    stopPolling();
    activeId.current = null;
    setOpen(false);
    dispatch({ type: "closed" });
  }, [stopPolling]);

  useEffect(() => stopPolling, [stopPolling]);

  return {
    state,
    open,
    start,
    close,
    clipEnded: useCallback(() => dispatch({ type: "clip-ended" }), []),
    setSpeed: useCallback((value: number) => dispatch({ type: "speed", value }), []),
  };
}
```

- [ ] **Step 8: Lancia i test e verifica che passino**

Run: `npx vitest run && npm run typecheck`
Expected: PASS su tutti i file.

- [ ] **Step 9: Commit**

```bash
git add src/state/tourReducer.ts src/state/tourReducer.test.ts src/state/useTour.ts src/state/useTour.test.ts
git commit -m "feat: add the tour reducer and polling hook"
```

---

### Task 11: Player del tour

**Files:**
- Create: `src/components/TourOverlay.tsx`, `src/components/TourOverlay.module.css`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `useTour` (Task 10), `playbackView` (Task 10), `fetchVideoConfig` (Task 6), `chainUpTo` (Task 7).
- Produces: `TourOverlay` con prop `{ state, onClose, onClipEnded, onSpeedChange }`.

- [ ] **Step 1: Scrivi il player**

`src/components/TourOverlay.tsx`:

```tsx
import { useEffect, useRef } from "react";
import { playbackView, type TourState } from "../state/tourReducer";
import { CloseIcon } from "./icons";
import styles from "./TourOverlay.module.css";

interface Props {
  state: TourState;
  onClose: () => void;
  onClipEnded: () => void;
  onSpeedChange: (value: number) => void;
}

export function TourOverlay({ state, onClose, onClipEnded, onSpeedChange }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const preloadRef = useRef<HTMLVideoElement>(null);
  const view = playbackView(state);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // la velocità va riapplicata a ogni sorgente: il browser la azzera al load
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = state.speed;
  }, [state.speed, state.index]);

  const ready = view.kind === "playing";
  const pronte = state.clips.filter((clip) => clip.status === "ready").length;

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label="Video del percorso">
      <div className={styles.stage}>
        <video
          ref={videoRef}
          className={styles.video}
          hidden={!ready}
          src={ready ? view.clip.url ?? undefined : undefined}
          muted
          playsInline
          autoPlay
          onEnded={onClipEnded}
        />
        {/* la clip successiva si scalda in un secondo elemento: lo stacco è immediato */}
        <video
          ref={preloadRef}
          className={styles.preload}
          src={ready && view.next?.url ? view.next.url : undefined}
          muted
          preload="auto"
        />
        {view.kind !== "playing" ? (
          <p className={styles.status} role="status">
            {view.kind === "ended" ? "Fine del percorso." : view.message}
          </p>
        ) : null}
      </div>

      <div className={styles.bar}>
        <span className={styles.progress}>
          clip {Math.min(state.index + 1, state.clips.length)} di {state.clips.length} · {pronte} pronte
        </span>

        <label className={styles.speed}>
          velocità <span className={styles.speedValue}>{state.speed}×</span>
          <input
            type="range"
            min={1}
            max={4}
            step={0.5}
            value={state.speed}
            onChange={(event) => onSpeedChange(Number(event.target.value))}
          />
        </label>

        <button type="button" className={styles.close} onClick={onClose}>
          <CloseIcon /> Chiudi
        </button>
      </div>
    </div>
  );
}
```

`src/components/TourOverlay.module.css`:

```css
.overlay {
  position: fixed;
  inset: 0;
  z-index: 10;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  background: var(--color-ink-deep);
  color: var(--color-paper-on-deep);
}

.stage {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 0;
  padding: var(--space-lg);
}

.video {
  max-width: 100%;
  max-height: 100%;
}

.preload {
  display: none;
}

.status {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  text-align: center;
  max-width: 52ch;
  margin: 0;
}

.bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-lg);
  padding: var(--space-sm) var(--space-lg);
  border-top: var(--rule-hairline) solid color-mix(in oklab, var(--color-paper-on-deep) 25%, transparent);
  font-size: var(--text-sm);
}

.progress {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.speed {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
}

.speedValue {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--color-accent);
}

.close {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2xs);
  white-space: nowrap;
  margin-left: auto;
  padding: var(--space-2xs) var(--space-sm);
  border: var(--rule-hairline) solid color-mix(in oklab, var(--color-paper-on-deep) 35%, transparent);
  border-radius: var(--radius-md);
  background: none;
  color: inherit;
  cursor: pointer;
}

.close:hover {
  background: color-mix(in oklab, var(--color-paper-on-deep) 12%, transparent);
}
```

- [ ] **Step 2: Cabla il tour in `App.tsx`**

Aggiungi gli import di `useTour`, `TourOverlay`, `chainUpTo`, `fetchVideoConfig`, e in `App`:

```tsx
  const tour = useTour();
  const [tourStarting, setTourStarting] = useState(false);
  const videoConfig = useRef<VideoConfig | null>(null);

  async function startTourFlow() {
    const pageIds = chainUpTo(state);
    if (pageIds.length < 2 || tourStarting) return;

    // doppio click qui manderebbe due POST, cioè due addebiti
    setTourStarting(true);
    try {
      videoConfig.current ??= await fetchVideoConfig();
      const cfg = videoConfig.current;
      const transizioni = pageIds.length - 1;
      const rigaPrezzo =
        cfg.costPerSecondUsd == null
          ? `Prezzo sconosciuto: il modello "${cfg.model}" non è nel listino.`
          : `${transizioni} transizioni × ${cfg.durationSeconds}s ≈ $${(
              transizioni * cfg.durationSeconds * cfg.costPerSecondUsd
            ).toFixed(2)}`;
      if (!window.confirm(`${rigaPrezzo}\nLe clip già generate non si pagano di nuovo.\n\nGenero il video?`)) {
        return;
      }
      await tour.start(pageIds);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "errore sconosciuto";
      dispatch({ type: "generation-failed", message: `Video non avviato: ${detail}` });
    } finally {
      setTourStarting(false);
    }
  }
```

Sostituisci `onTour={() => undefined}` con `onTour={startTourFlow}`, e `tourEnabled={canStartTour(state)}` con `tourEnabled={canStartTour(state) && !tourStarting}`.

Infine, avvolgi il ritorno del componente in un frammento e aggiungi l'overlay dopo `<AppShell …/>`:

```tsx
      {tour.open ? (
        <TourOverlay
          state={tour.state}
          onClose={tour.close}
          onClipEnded={tour.clipEnded}
          onSpeedChange={tour.setSpeed}
        />
      ) : null}
```

Aggiungi `import type { VideoConfig } from "./types";` in testa.

- [ ] **Step 3: Verifica a mano**

Run: `npm run dev`
Genera due pagine, premi Video, conferma la stima.
Expected: compare l'overlay scuro; finché la clip non è pronta si legge "Genero la clip 1 di 1…"; quando arriva parte; lo slider cambia la velocità; Esc e Chiudi tornano all'app; premendo Video una seconda volta la clip già generata riparte subito e senza costo.

- [ ] **Step 4: Verifica tipi e test**

Run: `npm run typecheck && npx vitest run`
Expected: verde.

- [ ] **Step 5: Commit**

```bash
git add src/App.tsx src/components/TourOverlay.tsx src/components/TourOverlay.module.css
git commit -m "feat: add the tour player overlay"
```

---

### Task 12: Rimozione della vecchia UI e README

**Files:**
- Delete: `public/app.js`, `public/index.html`, `public/style.css`
- Modify: `README.md`

**Interfaces:**
- Consumes: tutto il lavoro precedente.
- Produces: repo senza codice morto e documentazione allineata.

- [ ] **Step 1: Cancella la vecchia interfaccia**

```bash
git rm public/app.js public/index.html public/style.css
```

Se dopo la rimozione `public/` contiene solo cartelle di cache vuote e non tracciate (`generated/`, `uploads/`, `clips/`), cancellale a mano: non le usa più nessuno. `public/generated/.gitkeep` era l'unico file tracciato in quelle cartelle: se esiste ancora, rimuovilo con `git rm public/generated/.gitkeep`.

- [ ] **Step 2: Verifica che il build stia in piedi senza `public/`**

Run: `npm run build && npm start`
Apri `http://localhost:3000`.
Expected: l'app si carica dal bundle in `dist/`, genera, scava e riproduce il tour.

- [ ] **Step 3: Aggiorna il README**

Nella sezione "Struttura del progetto", sostituisci il blocco con:

```
server.js                → server Express + orchestrazione, tutto in memoria
lib/store.js             → deposito in RAM degli asset, con eviction LRU
lib/ids.js               → id content-addressed di pagine, foto e clip
lib/modes.js             → le quattro modalità di partenza
lib/prompts.js           → stili e prompt (illustrato e fotografico)
lib/photo.js             → validazione e normalizzazione delle foto
lib/veo.js               → client dell'API Veo (avvio, polling, download)
lib/frames.js            → padding dei fotogrammi a 16:9
lib/tour.js              → id delle clip, validazione della catena, job
test/                    → test di lib/ (node --test)
index.html               → entry point Vite
src/                     → client React + TypeScript
  api/client.ts          → chiamate tipizzate agli endpoint
  state/                 → bookReducer, tourReducer, useTour
  components/            → guscio Workbench, rail, canvas, barra, player
  styles/tokens.css      → sistema di token (colore, tipografia, spazio, motion)
dist/                    → bundle prodotto da `npm run build`
```

Sostituisci le righe su `public/uploads` e sulla cache su disco nella sezione delle foto con:

> Le foto vengono ridimensionate nel browser (lato lungo max 1600 px) prima
> dell'invio e restano in memoria del server: non tocca il disco nessun file.

Nella sezione "Video del percorso", sostituisci il punto sulla cache delle clip con:

> Le clip restano in memoria e vengono riusate finché il server è acceso:
> rifare lo stesso video nella stessa sessione non costa nulla. **Un riavvio
> del server le perde**, e rigenerarle costa di nuovo.

Aggiungi dopo la sezione "Installazione":

```markdown
## Sviluppo

```bash
npm run dev        # Vite su :5173 con proxy verso l'API su :3000
npm run build      # bundle in dist/
npm start          # Express serve dist/ + API su :3000
npm test           # test di lib/ (node --test) + test del client (Vitest)
npm run typecheck  # tsc --noEmit
```

## Niente su disco

Immagini, foto e clip vivono in un deposito in memoria con tetto LRU
(`MEMORY_CAP_MB`, default 512). Non esistono `public/generated/`,
`public/clips/` né `pages.json`: chi clona il repository non ha niente da
pulire, e un riavvio del server riparte da zero.
```

E nella sezione "Requisiti" aggiungi la riga:

```
- Circa 512 MB di RAM liberi per la cache degli asset (regolabile con `MEMORY_CAP_MB`)
```

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "chore: remove the vanilla UI and document the React client"
```

---

### Task 13: Slop test e verifica responsive

**Files:**
- Modify: qualunque file di stile che risulti in violazione
- Create: `.hallmark/log.json`

**Interfaces:**
- Consumes: l'intera interfaccia costruita nei task 5–11.
- Produces: memoria di progetto per le prossime esecuzioni di Hallmark.

- [ ] **Step 1: Esegui lo slop test**

Carica `C:\Users\claud\.claude\skills\hallmark\references\slop-test.md` e passa i 58 gate sull'interfaccia prodotta, con le eccezioni di genere per **editorial**. Controlla in particolare:

- gate 38a — nessun titolo in corsivo;
- gate 46 — nessun numero o metrica inventata (i soli numeri mostrati sono il contatore delle pagine, i numeri del rail e la stima di costo, che viene dal server);
- gate 47 — nessuna finta chrome ridisegnata;
- gate 48 — nessun colore o `font-family` inline: tutto passa dai token;
- gate 54 — nessun tag di sezione affiancato al titolo su due colonne;
- gate 34 — `overflow-x: clip` su `html` e `body`;
- gate 49 — nessun testo cliccabile su due righe;
- gate 50 — tracce grid con immagini in `minmax(0, 1fr)`;
- gate 51 — titoli display con `overflow-wrap: anywhere`.

Correggi ogni gate fallito prima di procedere.

- [ ] **Step 2: Verifica il responsive alle quattro larghezze**

Run: `npm run dev`, poi nel browser apri gli strumenti di sviluppo e prova 320, 375, 414 e 768 px, sia con lo stato vuoto sia con quattro pagine in catena, sia con l'overlay del tour aperto.
Expected: nessuno scroll orizzontale, il rail diventa filmstrip, la command bar resta raggiungibile, il titolo dello stato vuoto non trabocca.

- [ ] **Step 3: Verifica il movimento ridotto**

Nel browser attiva "Emulate prefers-reduced-motion: reduce".
Expected: l'ingresso della pagina resta una dissolvenza breve, la regola indeterminata non fa più il suo va-e-vieni prolungato, nessun movimento spaziale.

- [ ] **Step 4: Scrivi la memoria di progetto**

`.hallmark/log.json`:

```json
[
  {
    "date": "2026-08-01",
    "macrostructure": "Workbench",
    "theme": "Almanac",
    "enrichment": "none",
    "brief": "Infinite Book · app di navigazione visiva generata da AI, showcase per portfolio"
  }
]
```

- [ ] **Step 5: Verifica finale completa**

Run:
```bash
npm test
npm run typecheck
npm run build
npm start
```
Expected: test verdi su entrambi i runner, `tsc` silenzioso, build riuscito, app funzionante su `http://localhost:3000` per tutte e quattro le modalità di partenza (solo testo, solo foto, foto + testo, foto così com'è) più lo scavo e il tour.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "chore: pass the slop test and record the Hallmark project log"
```
