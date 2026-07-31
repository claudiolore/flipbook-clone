# Foto come punto di partenza — piano di implementazione

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permettere di far partire il flipbook da una foto caricata dall'utente, in quattro modalità (solo testo, foto come soggetto, foto guidata da testo, foto usata così com'è), mantenendo intatto il flusso testuale esistente.

**Architecture:** La logica pura oggi dentro `server.js` viene estratta in quattro moduli sotto `lib/` (identità, modalità, prompt, foto), che diventano testabili senza chiamare Gemini. `server.js` resta solo Express + orchestrazione + cache su disco. Il client ridimensiona la foto in `<canvas>` e la manda in base64 sullo stesso endpoint JSON già esistente, senza dipendenze nuove.

**Tech Stack:** Node 18+, Express 4, sharp 0.33, `node:test` (built-in), JS vanilla lato client, Gemini image API.

## Global Constraints

- Spec di riferimento: `docs/superpowers/specs/2026-07-31-foto-come-prima-pagina-design.md`
- ESM in tutto il progetto (`"type": "module"`), import con estensione `.js` esplicita
- Nessuna dipendenza npm nuova: solo `express`, `dotenv`, `sharp` e `node:test`
- `VERSION` passa da `"v2"` a `"v3"` — invalidazione voluta della cache
- Limite foto: 6 MB di buffer decodificato; body limit Express `12mb`
- Mime ammessi: `image/png`, `image/jpeg`, `image/webp`
- Lato lungo massimo dopo il resize: 1600 px
- Beige di riferimento del progetto: `--paper: #f3ead9`, `--paper-deep: #ece0c9`
- I metadati privi di `style` valgono `"illustration"` — retrocompatibilità obbligatoria con `pages.json` esistente
- Messaggi di errore rivolti all'utente in italiano
- Le pagine dalla 2 in poi sono sempre 16:9; solo la pagina 1 in modalità `photo-as-is` ha aspect ratio nativo

## File Structure

| File | Responsabilità |
|---|---|
| `lib/ids.js` (nuovo) | `VERSION`, hashing, id content-addressed delle pagine e delle foto |
| `lib/modes.js` (nuovo) | le quattro modalità e la loro derivazione dall'input |
| `lib/prompts.js` (nuovo) | descrizioni di stile e le quattro funzioni prompt + dispatch per i figli |
| `lib/photo.js` (nuovo) | decodifica, validazione, normalizzazione e salvataggio delle foto (unico modulo che tocca sharp e il filesystem delle upload) |
| `server.js` (modificato) | Express, routing, orchestrazione, cache su disco |
| `public/index.html` (modificato) | controlli di upload nella form |
| `public/style.css` (modificato) | stile dei controlli, aspect ratio variabile |
| `public/app.js` (modificato) | stato della foto, resize client-side, drag & drop, rendering ad aspect variabile |
| `test/*.test.js` (nuovi) | test unitari su `lib/` |
| `README.md` (modificato) | documentazione delle modalità |

**Nota di deviazione dalla spec:** la spec elencava tre moduli in `lib/`. Il piano ne prevede quattro: `resolveMode` non appartiene né all'identità né ai prompt, quindi vive in `lib/modes.js`. Stessa architettura, un confine in più al posto giusto.

---

### Task 0: Repository git e ignore list

Il progetto non è ancora un repo git, quindi nessun task successivo potrebbe committare. Questo task crea il repo e mette al riparo segreti e artefatti generati.

**Files:**
- Create: `.gitignore`

- [ ] **Step 1: Inizializza il repo**

```bash
git init
```

- [ ] **Step 2: Scrivi `.gitignore`**

```gitignore
node_modules/
.env
public/generated/
public/uploads/
pages.json
```

- [ ] **Step 3: Verifica che `.env` non sia tracciabile**

Run: `git status --short --untracked-files=all`
Expected: nell'output NON compaiono `.env`, `node_modules/`, `public/generated/`, `pages.json`.

- [ ] **Step 4: Commit iniziale**

```bash
git add .gitignore .env.example README.md package.json package-lock.json server.js public/index.html public/style.css public/app.js docs
git commit -m "chore: initialize git repository with ignore list"
```

---

### Task 1: `lib/ids.js` — identità content-addressed

**Files:**
- Create: `lib/ids.js`
- Test: `test/ids.test.js`
- Modify: `package.json` (script `test`)

**Interfaces:**
- Consumes: niente
- Produces:
  - `VERSION: string` (valore `"v3"`)
  - `normalize(q?: string): string`
  - `hash(str: string): string` — 24 caratteri esadecimali
  - `photoHash(buffer: Buffer): string` — 24 caratteri esadecimali
  - `firstPageId({ mode: string, photo?: string, query?: string }): string`
  - `childPageId(parentId: string, x: number, y: number): string`

- [ ] **Step 1: Aggiungi lo script di test in `package.json`**

Nella sezione `"scripts"`, accanto a `start` e `dev`:

```json
"test": "node --test test/"
```

- [ ] **Step 2: Scrivi il test che fallisce**

Crea `test/ids.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { VERSION, normalize, hash, photoHash, firstPageId, childPageId } from "../lib/ids.js";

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
```

- [ ] **Step 3: Esegui il test per verificare che fallisca**

Run: `npm test`
Expected: FAIL — `Cannot find module '../lib/ids.js'`

- [ ] **Step 4: Scrivi `lib/ids.js`**

```js
import crypto from "node:crypto";

export const VERSION = "v3";

export function normalize(q) {
  return (q || "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function hash(str) {
  return crypto.createHash("sha256").update(str).digest("hex").slice(0, 24);
}

export function photoHash(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 24);
}

export function firstPageId({ mode, photo = "", query = "" }) {
  return hash(`first${VERSION}${mode}|${photo}|${normalize(query)}`);
}

export function childPageId(parentId, x, y) {
  return hash(`child${VERSION}${parentId}${x.toFixed(2)}${y.toFixed(2)}`);
}
```

- [ ] **Step 5: Esegui il test per verificare che passi**

Run: `npm test`
Expected: PASS — 8 test superati

- [ ] **Step 6: Commit**

```bash
git add package.json lib/ids.js test/ids.test.js
git commit -m "feat: add content-addressed id module with photo hashing"
```

---

### Task 2: `lib/modes.js` — derivazione della modalità

**Files:**
- Create: `lib/modes.js`
- Test: `test/modes.test.js`

**Interfaces:**
- Consumes: niente
- Produces:
  - `MODES: { TEXT: "text", PHOTO_SUBJECT: "photo-subject", PHOTO_GUIDED: "photo-guided", PHOTO_AS_IS: "photo-as-is" }`
  - `resolveMode({ hasPhoto: boolean, hasQuery: boolean, photoAsIs: boolean }): string` — lancia `Error` se né foto né testo
  - `styleForMode(mode: string): "photo" | "illustration"`

- [ ] **Step 1: Scrivi il test che fallisce**

Crea `test/modes.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { MODES, resolveMode, styleForMode } from "../lib/modes.js";

test("solo testo dà la modalità text", () => {
  assert.equal(resolveMode({ hasPhoto: false, hasQuery: true, photoAsIs: false }), MODES.TEXT);
});

test("solo foto dà photo-subject", () => {
  assert.equal(resolveMode({ hasPhoto: true, hasQuery: false, photoAsIs: false }), MODES.PHOTO_SUBJECT);
});

test("foto più testo dà photo-guided", () => {
  assert.equal(resolveMode({ hasPhoto: true, hasQuery: true, photoAsIs: false }), MODES.PHOTO_GUIDED);
});

test("il flag photoAsIs vince sulla presenza del testo", () => {
  assert.equal(resolveMode({ hasPhoto: true, hasQuery: true, photoAsIs: true }), MODES.PHOTO_AS_IS);
  assert.equal(resolveMode({ hasPhoto: true, hasQuery: false, photoAsIs: true }), MODES.PHOTO_AS_IS);
});

test("photoAsIs senza foto viene ignorato e resta text", () => {
  assert.equal(resolveMode({ hasPhoto: false, hasQuery: true, photoAsIs: true }), MODES.TEXT);
});

test("né foto né testo è un errore", () => {
  assert.throws(
    () => resolveMode({ hasPhoto: false, hasQuery: false, photoAsIs: false }),
    /testo o una foto/,
  );
});

test("solo photo-as-is produce lo stile fotografico", () => {
  assert.equal(styleForMode(MODES.PHOTO_AS_IS), "photo");
  assert.equal(styleForMode(MODES.PHOTO_SUBJECT), "illustration");
  assert.equal(styleForMode(MODES.PHOTO_GUIDED), "illustration");
  assert.equal(styleForMode(MODES.TEXT), "illustration");
});
```

- [ ] **Step 2: Esegui il test per verificare che fallisca**

Run: `npm test`
Expected: FAIL — `Cannot find module '../lib/modes.js'`

- [ ] **Step 3: Scrivi `lib/modes.js`**

```js
export const MODES = {
  TEXT: "text",
  PHOTO_SUBJECT: "photo-subject",
  PHOTO_GUIDED: "photo-guided",
  PHOTO_AS_IS: "photo-as-is",
};

export function resolveMode({ hasPhoto, hasQuery, photoAsIs }) {
  if (!hasPhoto && !hasQuery) {
    throw new Error("Serve un testo o una foto per iniziare.");
  }
  if (!hasPhoto) return MODES.TEXT;
  if (photoAsIs) return MODES.PHOTO_AS_IS;
  return hasQuery ? MODES.PHOTO_GUIDED : MODES.PHOTO_SUBJECT;
}

export function styleForMode(mode) {
  return mode === MODES.PHOTO_AS_IS ? "photo" : "illustration";
}
```

- [ ] **Step 4: Esegui il test per verificare che passi**

Run: `npm test`
Expected: PASS — tutti i test di `ids` e `modes` superati

- [ ] **Step 5: Commit**

```bash
git add lib/modes.js test/modes.test.js
git commit -m "feat: derive generation mode from input shape"
```

---

### Task 3: `lib/prompts.js` — prompt illustrati e fotografici

Le costanti e le due funzioni esistenti vengono spostate da `server.js` **verbatim**, senza modifiche al testo: qualsiasi ritocco cambierebbe le immagini prodotte in modo non voluto.

**Files:**
- Create: `lib/prompts.js`
- Test: `test/prompts.test.js`
- Reference: `server.js:38-93` (testo da spostare)

**Interfaces:**
- Consumes: niente
- Produces:
  - `STYLE_DESCRIPTION: string`
  - `PHOTO_STYLE_DESCRIPTION: string`
  - `firstPagePrompt(query: string): string`
  - `photoPagePrompt(query: string | null): string`
  - `childPagePrompt(): string`
  - `childPhotoPrompt(): string`
  - `promptForChild(style: string): string`

- [ ] **Step 1: Scrivi il test che fallisce**

Crea `test/prompts.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import {
  STYLE_DESCRIPTION,
  PHOTO_STYLE_DESCRIPTION,
  firstPagePrompt,
  photoPagePrompt,
  childPagePrompt,
  childPhotoPrompt,
  promptForChild,
} from "../lib/prompts.js";

test("firstPagePrompt include stile e soggetto", () => {
  const p = firstPagePrompt("l'antica Roma");
  assert.ok(p.includes(STYLE_DESCRIPTION));
  assert.ok(p.includes("l'antica Roma"));
});

test("photoPagePrompt senza query non nomina il lettore", () => {
  const p = photoPagePrompt(null);
  assert.ok(p.includes(STYLE_DESCRIPTION));
  assert.ok(!p.includes("The reader asked"));
});

test("photoPagePrompt con query la incorpora", () => {
  const p = photoPagePrompt("come funziona");
  assert.ok(p.includes("The reader asked"));
  assert.ok(p.includes("come funziona"));
});

test("childPagePrompt resta sullo stile illustrato", () => {
  const p = childPagePrompt();
  assert.ok(p.includes(STYLE_DESCRIPTION));
  assert.ok(!p.includes(PHOTO_STYLE_DESCRIPTION));
});

test("childPhotoPrompt usa lo stile fotografico e chiede il 16:9", () => {
  const p = childPhotoPrompt();
  assert.ok(p.includes(PHOTO_STYLE_DESCRIPTION));
  assert.ok(!p.includes(STYLE_DESCRIPTION));
  assert.ok(p.includes("16:9"));
});

test("entrambi i prompt figli vietano il cerchio rosso in output", () => {
  assert.ok(childPagePrompt().includes("Do NOT include the red circle"));
  assert.ok(childPhotoPrompt().includes("Do NOT include the red circle"));
});

test("promptForChild seleziona il prompt in base allo stile", () => {
  assert.equal(promptForChild("photo"), childPhotoPrompt());
  assert.equal(promptForChild("illustration"), childPagePrompt());
  assert.equal(promptForChild(undefined), childPagePrompt());
});
```

- [ ] **Step 2: Esegui il test per verificare che fallisca**

Run: `npm test`
Expected: FAIL — `Cannot find module '../lib/prompts.js'`

- [ ] **Step 3: Scrivi `lib/prompts.js`**

`STYLE_DESCRIPTION`, `firstPagePrompt` e `childPagePrompt` sono copiati identici da `server.js:38-93`.

```js
// --- Style description: single source of truth (beige/paper watercolor illustrated-book style) ---
export const STYLE_DESCRIPTION = `Painting style (must remain consistent across every page):
- Flat, edge-to-edge illustration on a plain warm beige background
- Clean, even dark gray or black ink outlines, consistent thin line weight
- Soft watercolor washes, muted pale palette: beige, ivory, pale green, pale blue, light gray, with restrained warm accents
- A large serif title printed at the top center of the image
- Calm, well-composed scene with breathing room

Critical framing rule: the illustration fills the entire frame as one
continuous surface. It is NOT a picture of a book.

Strict exclusions:
- No book, no open book, no double-page spread, no centre fold or spine,
  no gutter shadow down the middle, no book covers, no curled or stacked
  page edges, no bound pages, no notebook or sketchbook
- No frames, mounts, drop shadows, or any depiction of paper as an object
  sitting on a surface
- No decorative borders, seals, parchment aging cliches, ornate fonts, or scanned-paper texture
- No 3D render, photorealism, neon, dark themes, or modern app UI cards
- No dense paragraphs of text, watermarks, or tiny unreadable labels
- No tourist map roads, transit lines, or "travel-guide" framing`;

// --- Photographic counterpart, used when the chain started from a real photo ---
export const PHOTO_STYLE_DESCRIPTION = `Photographic style (must remain consistent across every page):
- Realistic photography, not illustration and not a 3D render
- Match the reference image: same lighting direction and quality, same colour
  temperature, same depth of field, same grain and sensor character
- Natural, plausible materials and surfaces

Strict exclusions:
- No illustration, no watercolour, no ink outlines, no painterly treatment
- No overlaid text, captions, titles, labels or watermarks
- No borders, frames, vignettes, mounts or drop shadows
- No collage, no split screens, no picture-in-picture`;

export function firstPagePrompt(query) {
  return `${STYLE_DESCRIPTION}

Subject: ${query}

Compose a single 16:9 illustrated explainer about the subject above,
drawn full-bleed across the whole frame as one flat panel.
Let the scene's content (objects, layout, metaphor) be whatever best
explains the subject — cross-section, exploded view, timeline, anatomy,
flow, comparison, or scene — chosen to fit this specific topic.

Output a single image, 16:9. Print the title clearly inside the image.`;
}

export function photoPagePrompt(query) {
  const guidance = query
    ? `

The reader asked: "${query}". Frame the photograph's subject through that
request — let it decide the title and what the illustration emphasises.`
    : "";

  return `${STYLE_DESCRIPTION}

The provided image is a photograph supplied by the reader.

Identify what the photograph shows and turn it into a single 16:9
illustrated explainer about that subject, drawn full-bleed across the
whole frame as one flat panel. Explain it visually — cross-section,
exploded view, anatomy, mechanism, or scene — whichever fits the subject.

Do not trace or reproduce the photograph pixel for pixel: reinterpret its
subject in the painting style described above.${guidance}

Output a single image, 16:9. Print the title clearly inside the image.`;
}

export function childPagePrompt() {
  return `${STYLE_DESCRIPTION}

You are continuing an illustrated explainer series.
The provided image is the previous illustration. A red circle marks
the area the reader pointed at.

Generate the next illustration: a single 16:9 image, full-bleed across
the whole frame, that goes deeper into whatever the red circle is on —
zoom in, expand its inner structure, or show its mechanism.

Critical: match the painting style of the provided image exactly
— same line weight, same background tone, same pastel beige palette,
same title typography. The two illustrations must feel hand-drawn by
the same artist, while remaining flat full-frame panels — never a book,
spread, or bound page.

Do NOT include the red circle or any cursor mark in the output.

Output a single image, 16:9.`;
}

export function childPhotoPrompt() {
  return `${PHOTO_STYLE_DESCRIPTION}

You are continuing a photographic series.
The provided image is a photograph. A red circle marks the area the
reader pointed at.

Generate the next photograph: a plausible close-up or macro shot of
whatever the red circle is on, as if the viewer physically moved closer.
Recompose the framing to 16:9 around that point — the reference may have
a different aspect ratio, so extend or crop the surrounding scene as
needed while keeping it consistent with what the reference shows.

Critical: keep photographic continuity with the reference — the same
place, the same light, the same moment, just closer.

Do NOT include the red circle or any cursor mark in the output.

Output a single image, 16:9.`;
}

export function promptForChild(style) {
  return style === "photo" ? childPhotoPrompt() : childPagePrompt();
}
```

- [ ] **Step 4: Esegui il test per verificare che passi**

Run: `npm test`
Expected: PASS — tutti i test superati

- [ ] **Step 5: Commit**

```bash
git add lib/prompts.js test/prompts.test.js
git commit -m "feat: add photographic prompt chain alongside illustrated one"
```

---

### Task 4: `lib/photo.js` — decodifica, validazione, normalizzazione

`normalizePhoto` applica `.rotate()` prima del resize: senza di esso le foto da smartphone con orientamento EXIF arriverebbero ruotate, e le coordinate del click sarebbero riferite all'immagine sbagliata.

**Files:**
- Create: `lib/photo.js`
- Test: `test/photo.test.js`

**Interfaces:**
- Consumes: `photoHash` da `lib/ids.js`
- Produces:
  - `PhotoError` — sottoclasse di `Error`, `name === "PhotoError"`
  - `ALLOWED_MIME: Set<string>`, `MAX_BYTES: number` (6291456), `MAX_EDGE: number` (1600)
  - `decodePhoto({ dataBase64: string, mimeType: string }): Promise<{ buffer: Buffer, width: number, height: number }>`
  - `normalizePhoto(buffer: Buffer): Promise<{ buffer: Buffer, width: number, height: number }>`
  - `savePhoto(uploadsDir: string, buffer: Buffer): Promise<{ id: string, file: string }>`

- [ ] **Step 1: Scrivi il test che fallisce**

Le fixture sono generate da sharp a runtime, così il repo non contiene binari di test.

Crea `test/photo.test.js`:

```js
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
```

- [ ] **Step 2: Esegui il test per verificare che fallisca**

Run: `npm test`
Expected: FAIL — `Cannot find module '../lib/photo.js'`

- [ ] **Step 3: Scrivi `lib/photo.js`**

```js
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { photoHash } from "./ids.js";

export const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);
export const MAX_BYTES = 6 * 1024 * 1024;
export const MAX_EDGE = 1600;

export class PhotoError extends Error {
  constructor(message) {
    super(message);
    this.name = "PhotoError";
  }
}

export async function decodePhoto({ dataBase64, mimeType } = {}) {
  if (!ALLOWED_MIME.has(mimeType)) {
    throw new PhotoError("Formato non supportato: usa PNG, JPEG o WebP.");
  }
  if (typeof dataBase64 !== "string" || dataBase64.length === 0) {
    throw new PhotoError("Foto mancante.");
  }

  const buffer = Buffer.from(dataBase64, "base64");
  if (buffer.length === 0) {
    throw new PhotoError("Foto non valida.");
  }
  if (buffer.length > MAX_BYTES) {
    throw new PhotoError("Foto troppo grande: il limite è 6 MB.");
  }

  let meta;
  try {
    meta = await sharp(buffer).metadata();
  } catch {
    throw new PhotoError("Il file non è un'immagine leggibile.");
  }
  if (!meta.width || !meta.height) {
    throw new PhotoError("Il file non è un'immagine leggibile.");
  }

  return { buffer, width: meta.width, height: meta.height };
}

export async function normalizePhoto(buffer) {
  const out = await sharp(buffer)
    .rotate() // applica l'orientamento EXIF: senza, le foto da telefono arrivano ruotate
    .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer();

  const meta = await sharp(out).metadata();
  return { buffer: out, width: meta.width, height: meta.height };
}

export async function savePhoto(uploadsDir, buffer) {
  const id = photoHash(buffer);
  const file = path.join(uploadsDir, `${id}.png`);
  await fs.mkdir(uploadsDir, { recursive: true });
  try {
    await fs.access(file);
  } catch {
    await fs.writeFile(file, buffer);
  }
  return { id, file };
}
```

- [ ] **Step 4: Esegui il test per verificare che passi**

Run: `npm test`
Expected: PASS — tutti i test superati

- [ ] **Step 5: Commit**

```bash
git add lib/photo.js test/photo.test.js
git commit -m "feat: add photo decode, validation and normalization module"
```

---

### Task 5: `server.js` usa i moduli, nessun comportamento nuovo

Refactor puro: `server.js` importa da `lib/` e perde il codice duplicato. Nessuna funzionalità cambia, tranne `VERSION` che passa a `v3` e quindi rigenera al primo uso. Questo task va tenuto separato dal successivo perché è l'unico punto in cui si può verificare che il flusso testuale sia intatto prima di aggiungerci sopra la logica delle foto.

**Files:**
- Modify: `server.js` — rimuovi le righe 37-57 (`STYLE_DESCRIPTION`), 59-93 (le due funzioni prompt), 95-107 (`normalize`, `hash`, `firstPageId`, `childPageId`), e la costante `VERSION` alla riga 12

**Interfaces:**
- Consumes: tutto ciò che `lib/ids.js` e `lib/prompts.js` producono
- Produces: nessuna interfaccia nuova

- [ ] **Step 1: Sostituisci le definizioni locali con gli import**

In testa al file, dopo gli import esistenti:

```js
import { firstPageId, childPageId } from "./lib/ids.js";
import { firstPagePrompt, childPagePrompt } from "./lib/prompts.js";
```

Poi elimina dal file: la costante `VERSION`, il blocco `STYLE_DESCRIPTION`, le funzioni `firstPagePrompt`, `childPagePrompt`, `normalize`, `hash`, `firstPageId`, `childPageId`. Restano in `server.js` `imagePathFor`, `compositeMarker`, `callGeminiImage`, `serialize` e le rotte.

- [ ] **Step 2: Adegua la chiamata a `firstPageId`**

La firma è cambiata da posizionale a oggetto. Nella rotta, dove ora c'è `const id = firstPageId(q);`, scrivi:

```js
const id = firstPageId({ mode: "text", query: q });
```

- [ ] **Step 3: Verifica che i test unitari passino ancora**

Run: `npm test`
Expected: PASS — nessun test tocca `server.js`, ma un errore di sintassi negli import si vedrebbe qui solo se importati; procedi comunque al passo successivo.

- [ ] **Step 4: Verifica che il server parta**

Run: `npm start`
Expected: `📖 Flipbook clone in ascolto su http://localhost:3000`, nessun `ReferenceError` né `SyntaxError`.

- [ ] **Step 5: Verifica manuale del flusso testuale**

Apri `http://localhost:3000`, genera la pagina per "l'antica Roma", poi clicca su un punto dell'immagine.
Expected: entrambe le pagine si generano come prima; in `public/generated/` compaiono due nuovi file (gli id sono cambiati per via di `v3`).

- [ ] **Step 6: Commit**

```bash
git add server.js
git commit -m "refactor: move ids and prompts out of server into lib modules"
```

---

### Task 6: endpoint `/api/page` con le quattro modalità

**Files:**
- Modify: `server.js`

**Interfaces:**
- Consumes: `firstPageId`, `childPageId` da `lib/ids.js`; `MODES`, `resolveMode`, `styleForMode` da `lib/modes.js`; `photoPagePrompt`, `firstPagePrompt`, `promptForChild` da `lib/prompts.js`; `PhotoError`, `decodePhoto`, `normalizePhoto`, `savePhoto` da `lib/photo.js`
- Produces: la risposta JSON `{ page: { id, imageUrl, parentId, parentClick, initialQuery, style, sourcePhoto, width, height } }`

- [ ] **Step 1: Aggiorna import, costanti e body limit**

Aggiungi agli import:

```js
import { MODES, resolveMode, styleForMode } from "./lib/modes.js";
import { photoPagePrompt, promptForChild } from "./lib/prompts.js";
import { PhotoError, decodePhoto, normalizePhoto, savePhoto } from "./lib/photo.js";
```

Accanto a `GENERATED_DIR`:

```js
const UPLOADS_DIR = path.join(__dirname, "public", "uploads");
```

Accanto al `mkdir` esistente:

```js
await fs.mkdir(UPLOADS_DIR, { recursive: true });
```

E cambia il body limit:

```js
app.use(express.json({ limit: "12mb" }));
```

- [ ] **Step 2: Aggiungi l'helper per le dimensioni di una pagina**

Sotto `imagePathFor`:

```js
async function pageDimensions(imgPath) {
  const meta = await (await import("sharp")).default(imgPath).metadata();
  return { width: meta.width, height: meta.height };
}
```

- [ ] **Step 3: Riscrivi il ramo "prima pagina"**

Sostituisci l'intero blocco `if (typeof query === "string") { ... }` con:

```js
    const { query, photo, photoAsIs } = req.body || {};
    const hasQuery = typeof query === "string" && query.trim().length > 0;
    const hasPhoto = !!photo && typeof photo === "object";

    if (hasQuery || hasPhoto) {
      const q = hasQuery ? query.trim() : "";
      if (hasQuery && q.length > 300) {
        return res.status(400).json({ error: "query deve avere 1-300 caratteri" });
      }

      const mode = resolveMode({ hasPhoto, hasQuery, photoAsIs: !!photoAsIs });
      const style = styleForMode(mode);

      let normalized = null;
      let sourcePhoto = null;
      if (hasPhoto) {
        const decoded = await decodePhoto(photo);
        normalized = await normalizePhoto(decoded.buffer);
        const saved = await savePhoto(UPLOADS_DIR, normalized.buffer);
        sourcePhoto = saved.id;
      }

      const id = firstPageId({ mode, photo: sourcePhoto || "", query: q });
      const imgPath = imagePathFor(id);

      if (!fssync.existsSync(imgPath) || fssync.statSync(imgPath).size === 0) {
        if (mode === MODES.PHOTO_AS_IS) {
          // nessuna chiamata a Gemini: la foto normalizzata è già la pagina 1
          await fs.writeFile(imgPath, normalized.buffer);
        } else {
          await serialize(async () => {
            const buf = await callGeminiImage({
              promptText: hasPhoto ? photoPagePrompt(hasQuery ? q : null) : firstPagePrompt(q),
              referenceImageBase64: hasPhoto ? normalized.buffer.toString("base64") : undefined,
            });
            await fs.writeFile(imgPath, buf);
          });
        }
      }

      const { width, height } = await pageDimensions(imgPath);
      pagesMeta[id] = {
        parentId: null,
        parentClick: null,
        initialQuery: hasQuery ? q : null,
        style,
        sourcePhoto,
        width,
        height,
      };
      await saveMeta();

      return res.json({
        page: {
          id,
          imageUrl: `/generated/${id}.png`,
          parentId: null,
          parentClick: null,
          initialQuery: hasQuery ? q : null,
          style,
          sourcePhoto,
          width,
          height,
        },
      });
    }
```

Nota: la destrutturazione di `query`, `photo`, `photoAsIs` sostituisce quella esistente in testa alla rotta, che va rimossa (`parentId` e `parentClick` vengono letti nel ramo successivo).

- [ ] **Step 4: Aggiorna il ramo "pagina figlia"**

Nel ramo child, dopo aver validato `parentId` e le coordinate, lo stile viene ereditato dal padre e mai preso dal client:

```js
      const parentMeta = pagesMeta[parentId] || {};
      const style = parentMeta.style === "photo" ? "photo" : "illustration";
```

Nella generazione, sostituisci `promptText: childPagePrompt()` con:

```js
            promptText: promptForChild(style),
```

E la scrittura dei metadati e la risposta diventano:

```js
      const { width, height } = await pageDimensions(imgPath);
      pagesMeta[id] = {
        parentId,
        parentClick: { x, y },
        initialQuery: null,
        style,
        sourcePhoto: parentMeta.sourcePhoto || null,
        width,
        height,
      };
      await saveMeta();

      return res.json({
        page: {
          id,
          imageUrl: `/generated/${id}.png`,
          parentId,
          parentClick: { x, y },
          initialQuery: null,
          style,
          sourcePhoto: parentMeta.sourcePhoto || null,
          width,
          height,
        },
      });
```

- [ ] **Step 5: Mappa `PhotoError` su 400**

Nel `catch` finale della rotta, prima del `return res.status(500)`:

```js
    if (err instanceof PhotoError) {
      return res.status(400).json({ error: err.message });
    }
```

E la destrutturazione del ramo child va letta dal body:

```js
    const { parentId, parentClick } = req.body || {};
```

- [ ] **Step 6: Verifica che i test unitari passino**

Run: `npm test`
Expected: PASS

- [ ] **Step 7: Verifica manuale con curl — modalità `photo-as-is`, senza consumare quota**

Con il server avviato, genera un PNG verticale di prova e invialo:

```bash
node -e "const s=require('sharp');s({create:{width:600,height:900,channels:3,background:{r:120,g:160,b:200}}}).png().toBuffer().then(b=>console.log(b.toString('base64')))" > /tmp/b64.txt
node -e "const fs=require('fs');const b=fs.readFileSync('/tmp/b64.txt','utf8').trim();fs.writeFileSync('/tmp/body.json',JSON.stringify({photo:{dataBase64:b,mimeType:'image/png'},photoAsIs:true}))"
curl -s -X POST http://localhost:3000/api/page -H "Content-Type: application/json" --data @/tmp/body.json
```

Expected: JSON con `"style":"photo"`, `"width":600`, `"height":900`, `sourcePhoto` non nullo. Nessuna chiamata a Gemini nei log del server.

- [ ] **Step 8: Verifica manuale con curl — payload non valido**

```bash
curl -s -X POST http://localhost:3000/api/page -H "Content-Type: application/json" \
  -d '{"photo":{"dataBase64":"bm9uIHVuJ2ltbWFnaW5l","mimeType":"image/png"}}'
curl -s -X POST http://localhost:3000/api/page -H "Content-Type: application/json" -d '{}'
```

Expected: la prima risposta è 400 con `"Il file non è un'immagine leggibile."`; la seconda è 400 con `"corpo della richiesta non valido"`.

- [ ] **Step 9: Commit**

```bash
git add server.js
git commit -m "feat: accept photo input in four generation modes"
```

---

### Task 7: rendering ad aspect ratio variabile

Va prima dell'interfaccia di upload: si verifica con una pagina testuale (nessuna regressione) e con la pagina `photo-as-is` già creata via curl nel task precedente.

**Files:**
- Modify: `public/style.css:106-137`
- Modify: `public/app.js` (funzione `render`)

**Interfaces:**
- Consumes: i campi `width` e `height` della pagina restituiti dal server
- Produces: la variabile CSS `--page-ar` su `.canvas-area`

- [ ] **Step 1: Rendi variabile l'aspect ratio nel CSS**

In `.canvas-area`, sostituisci `aspect-ratio: 16 / 9;` con:

```css
  aspect-ratio: var(--page-ar, 16 / 9);
  max-height: 78vh;
```

In `#pageImage`, sostituisci `object-fit: cover;` con:

```css
  object-fit: contain;
```

Il `max-height` evita che una foto verticale molto allungata spinga la striscia di miniature fuori dallo schermo. `contain` invece di `cover` garantisce che il rettangolo dell'`<img>` coincida con il contenuto visibile: è ciò che rende esatte le coordinate del click.

- [ ] **Step 2: Imposta `--page-ar` in `render()`**

In `public/app.js`, dentro `render()`, nel ramo `if (page) { ... }`, subito dopo `els.pageImage.src = ...`:

```js
    if (page.width && page.height) {
      els.canvasArea.style.setProperty("--page-ar", `${page.width} / ${page.height}`);
    } else {
      els.canvasArea.style.removeProperty("--page-ar");
    }
```

E nel ramo `else` (nessuna pagina), subito dopo `els.pageImage.hidden = true;`:

```js
    els.canvasArea.style.removeProperty("--page-ar");
```

- [ ] **Step 3: Verifica manuale — nessuna regressione sul flusso testuale**

Riavvia il server, apri `http://localhost:3000`, genera "l'antica Roma".
Expected: la pagina resta 16:9 e riempie l'area come prima; un click genera la pagina successiva.

- [ ] **Step 4: Verifica manuale — pagina verticale**

Recupera l'`id` restituito dal curl del Task 6 e apri direttamente `http://localhost:3000/generated/<id>.png` per confermare che il file sia 600×900. Poi, per verificare il rendering nell'app, rigenera quella pagina dal client dopo il Task 8 — a questo punto basta confermare che `--page-ar` viene impostata: in console del browser, dopo una generazione testuale, esegui `getComputedStyle(document.getElementById("canvasArea")).aspectRatio`.
Expected: `16 / 9` per una pagina testuale.

- [ ] **Step 5: Commit**

```bash
git add public/style.css public/app.js
git commit -m "feat: render pages at their native aspect ratio"
```

---

### Task 8: interfaccia di upload nel client

**Files:**
- Modify: `public/index.html:22-25`
- Modify: `public/style.css` (in coda)
- Modify: `public/app.js`

**Interfaces:**
- Consumes: l'endpoint `POST /api/page` con `{ query?, photo?: { dataBase64, mimeType }, photoAsIs? }`
- Produces: nessuna interfaccia per altri task

- [ ] **Step 1: Aggiungi i controlli in `public/index.html`**

Sostituisci il blocco della form (righe 22-25) con:

```html
    <form id="topicForm" class="topic-form">
      <input id="photoInput" type="file" accept="image/png,image/jpeg,image/webp" hidden />
      <label for="photoInput" class="attach-btn" title="Carica una foto">📎</label>
      <input id="topicInput" type="text" maxlength="300" placeholder="Digita un tema, es. “l'antica Roma”…" autocomplete="off" />
      <button id="generateBtn" type="submit" disabled>Genera</button>
    </form>

    <div id="photoChip" class="photo-chip" hidden>
      <img id="photoThumb" alt="" />
      <span id="photoName"></span>
      <button type="button" id="photoRemove" title="Rimuovi la foto">✕</button>
      <label class="as-is">
        <input type="checkbox" id="photoAsIsInput" />
        usa la foto così com'è come prima pagina
      </label>
    </div>
```

Nota: `generateBtn` parte `disabled`, perché ora la condizione di validità è "testo oppure foto" e viene calcolata da JS.

- [ ] **Step 2: Aggiungi gli stili in coda a `public/style.css`**

```css
.attach-btn {
  display: grid;
  place-items: center;
  width: 42px;
  flex: 0 0 42px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: #fffdf8;
  cursor: pointer;
  font-size: 18px;
  user-select: none;
}
.attach-btn:hover { background: var(--paper-deep); }

.photo-chip {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin: 10px 0 0;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: #fffdf8;
  font-size: 14px;
  color: var(--ink-soft);
}
.photo-chip img {
  width: 46px;
  height: 46px;
  object-fit: cover;
  border-radius: 8px;
  display: block;
}
.photo-chip #photoName {
  max-width: 22ch;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.photo-chip #photoRemove {
  border: none;
  background: none;
  color: var(--ink-soft);
  cursor: pointer;
  font-size: 15px;
  padding: 2px 6px;
}
.photo-chip #photoRemove:hover { color: var(--accent); }
.photo-chip .as-is {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  cursor: pointer;
}

.drop-active { outline: 2px dashed var(--accent); outline-offset: 3px; }
```

- [ ] **Step 3: Aggiungi lo stato della foto e i riferimenti agli elementi in `public/app.js`**

Nell'oggetto `state`, aggiungi:

```js
  photo: null, // {dataBase64, mimeType, name, previewUrl}
```

Nell'oggetto `els`, aggiungi:

```js
  photoInput: document.getElementById("photoInput"),
  photoChip: document.getElementById("photoChip"),
  photoThumb: document.getElementById("photoThumb"),
  photoName: document.getElementById("photoName"),
  photoRemove: document.getElementById("photoRemove"),
  photoAsIsInput: document.getElementById("photoAsIsInput"),
```

- [ ] **Step 4: Aggiungi il resize client-side**

Sopra la funzione `render`:

```js
const MAX_EDGE = 1600;
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp"];

async function fileToResizedBase64(file) {
  // imageOrientation: "from-image" applica l'orientamento EXIF delle foto da telefono
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
  return { dataBase64: dataUrl.split(",")[1], mimeType: "image/jpeg", previewUrl: dataUrl };
}
```

- [ ] **Step 5: Aggiungi la gestione della chip e la validità del submit**

```js
function renderPhotoChip() {
  if (state.photo) {
    els.photoChip.hidden = false;
    els.photoThumb.src = state.photo.previewUrl;
    els.photoName.textContent = state.photo.name;
    els.input.placeholder = "cosa vuoi sapere di questa foto? (opzionale)";
  } else {
    els.photoChip.hidden = true;
    els.photoThumb.removeAttribute("src");
    els.photoName.textContent = "";
    els.photoAsIsInput.checked = false;
    els.input.placeholder = "Digita un tema, es. “l'antica Roma”…";
  }
  updateSubmitState();
}

function updateSubmitState() {
  const ready = !!state.photo || els.input.value.trim().length > 0;
  els.generateBtn.disabled = state.loading || !ready;
}

async function acceptPhotoFile(file) {
  if (!file) return;
  if (!ALLOWED_TYPES.includes(file.type)) {
    showError("Formato non supportato: usa PNG, JPEG o WebP.");
    return;
  }
  clearError();
  try {
    const resized = await fileToResizedBase64(file);
    state.photo = { ...resized, name: file.name };
    renderPhotoChip();
  } catch {
    showError("Non riesco a leggere questa immagine. Provane un'altra.");
  }
}

function clearPhoto() {
  state.photo = null;
  els.photoInput.value = "";
  renderPhotoChip();
}
```

- [ ] **Step 6: Collega gli eventi**

In coda al file, prima della chiamata finale a `render()`:

```js
els.photoInput.addEventListener("change", (e) => acceptPhotoFile(e.target.files?.[0]));
els.photoRemove.addEventListener("click", clearPhoto);
els.input.addEventListener("input", updateSubmitState);

for (const target of [els.form, els.canvasArea]) {
  target.addEventListener("dragover", (e) => {
    e.preventDefault();
    target.classList.add("drop-active");
  });
  target.addEventListener("dragleave", () => target.classList.remove("drop-active"));
  target.addEventListener("drop", (e) => {
    e.preventDefault();
    target.classList.remove("drop-active");
    acceptPhotoFile(e.dataTransfer?.files?.[0]);
  });
}
```

- [ ] **Step 7: Aggiorna `setLoading` e il submit**

In `setLoading`, sostituisci `els.generateBtn.disabled = isLoading;` con:

```js
  els.photoInput.disabled = isLoading;
  updateSubmitState();
```

Sostituisci l'handler del submit con:

```js
els.form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (state.loading) return;
  const query = els.input.value.trim();
  if (!query && !state.photo) return;

  clearError();
  setLoading(true, "Sto disegnando la prima pagina…");
  try {
    const body = {};
    if (query) body.query = query;
    if (state.photo) {
      body.photo = { dataBase64: state.photo.dataBase64, mimeType: state.photo.mimeType };
      body.photoAsIs = els.photoAsIsInput.checked;
    }
    const page = await requestPage(body);
    state.pages = [page];
    state.currentIndex = 0;
    render();
  } catch (err) {
    showError("Generazione fallita: " + err.message + ". Prova a rigenerare o cambia argomento.");
  } finally {
    setLoading(false);
  }
});
```

- [ ] **Step 8: Aggiorna il reset e l'inizializzazione**

Nell'handler di `resetBtn`, dopo `els.input.value = "";`:

```js
  clearPhoto();
```

E sostituisci la chiamata finale `render();` con:

```js
renderPhotoChip();
render();
```

- [ ] **Step 9: Verifica manuale dei quattro percorsi**

Con `npm start` e la chiave Gemini configurata, su `http://localhost:3000`:

1. Solo testo: scrivi "l'antica Roma" → illustrazione beige 16:9, come prima.
2. Solo foto: 📎 scegli una foto, lascia il testo vuoto → illustrazione beige 16:9 che spiega il soggetto della foto.
3. Foto + testo: stessa foto, aggiungi "come funziona" → illustrazione beige guidata dalla domanda.
4. Foto così com'è: stessa foto, spunta la checkbox → la pagina 1 è la foto, con l'aspect ratio nativo (verticale se la foto è verticale) e senza attesa di generazione. Clicca su un dettaglio → la pagina 2 è un close-up fotografico 16:9, non un'illustrazione.

Verifica anche: drag & drop di un'immagine sull'area centrale popola la chip; "✕" la rimuove e il placeholder torna quello originale; `Genera` è disabilitato con campo vuoto e nessuna foto; `Ricomincia` azzera anche la foto.

- [ ] **Step 10: Commit**

```bash
git add public/index.html public/style.css public/app.js
git commit -m "feat: add photo upload UI with drag and drop"
```

---

### Task 9: documentazione

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Documenta le quattro modalità**

Dopo la sezione "Come funziona", inserisci:

```markdown
## Da cosa può partire una pagina

| Input | Cosa succede |
|---|---|
| solo testo | illustrazione beige 16:9 sul tema scritto |
| solo foto | l'AI riconosce il soggetto della foto e ne disegna la versione illustrata |
| foto + testo | come sopra, ma inquadrata dalla tua domanda |
| foto + "usa la foto così com'è" | la pagina 1 è la tua foto, con il suo aspect ratio originale e nessun costo di generazione; dal primo click in poi si scava in fotografia, non in illustrazione |

Le foto vengono ridimensionate nel browser (lato lungo max 1600 px) prima
dell'invio, e salvate in `public/uploads/` con nome derivato dal loro
contenuto — la stessa foto non viene mai rielaborata due volte.
```

- [ ] **Step 2: Aggiorna la struttura del progetto**

Nella sezione "Struttura del progetto", sostituisci il blocco con:

```
server.js                → server Express + orchestrazione e caching
lib/ids.js               → id content-addressed di pagine e foto
lib/modes.js             → le quattro modalità di partenza
lib/prompts.js           → stili e prompt (illustrato e fotografico)
lib/photo.js             → validazione, normalizzazione e salvataggio delle foto
test/                    → test unitari (node --test)
public/index.html        → pagina
public/style.css         → stile carta/beige
public/app.js            → logica client (upload, click, cronologia, miniature)
public/generated/        → immagini generate (cache su disco)
public/uploads/          → foto caricate, normalizzate
pages.json               → metadati delle pagine generate
```

- [ ] **Step 3: Documenta i test**

Nella sezione "Note", aggiungi:

```markdown
- I test unitari coprono `lib/` e non chiamano l'API: `npm test`.
- Le foto accettate sono PNG, JPEG e WebP, fino a 6 MB.
```

- [ ] **Step 4: Verifica**

Run: `npm test`
Expected: PASS — controprova che i comandi documentati siano quelli reali.

- [ ] **Step 5: Commit**

```bash
git add README.md
git commit -m "docs: document photo input modes and lib layout"
```

---

## Self-Review

**Copertura della spec:**

| Requisito della spec | Task |
|---|---|
| Quattro modalità derivate dall'input | 2, 6 |
| `photo-as-is` senza chiamata Gemini | 6 (step 3) |
| Trasporto JSON, resize client, body limit `12mb` | 6 (step 1), 8 (step 4) |
| Validazione mime / 6 MB / sharp | 4 |
| `photoHash`, `firstPageId` con mode, `VERSION` a `v3` | 1 |
| `public/uploads/<photoHash>.png` | 4 (`savePhoto`), 6 (step 1) |
| Campi `style`, `sourcePhoto`, `width`, `height` in `pages.json` | 6 |
| Stile ereditato dal padre, mai dal client | 6 (step 4) |
| `photoPagePrompt`, `PHOTO_STYLE_DESCRIPTION`, `childPhotoPrompt`, dispatch | 3 |
| UI: 📎, chip, checkbox, drag & drop, submit condizionale, reset | 8 |
| Aspect ratio variabile + `object-fit: contain` + click esatto | 7 |
| Quattro moduli in `lib/` | 1, 2, 3, 4 |
| Tabella degli errori, `PhotoError` → 400 | 4, 6 (step 5), 8 (step 5) |
| Test su `ids`, `photo`, `prompts` | 1, 3, 4 |
| Retrocompatibilità con metadati senza `style` | 6 (step 4), 3 (`promptForChild(undefined)`) |
| Verifica manuale dei quattro percorsi | 8 (step 9) |

Nessun requisito della spec è rimasto senza task. Il `git init` (Task 0) non era nella spec ed è stato aggiunto perché senza repo nessun task potrebbe committare.

**Placeholder:** nessun TBD, nessun "gestisci gli errori" generico — ogni errore ha messaggio e status espliciti; ogni step di codice ha il codice.

**Coerenza dei nomi tra task:** `firstPageId({ mode, photo, query })` è definita nel Task 1 e chiamata con la stessa forma nei Task 5 e 6. `styleForMode` (Task 2) è usata nel Task 6. `promptForChild(style)` (Task 3) è usata nel Task 6. `decodePhoto` / `normalizePhoto` / `savePhoto` / `PhotoError` (Task 4) sono usate nel Task 6 con le firme dichiarate. `updateSubmitState`, `renderPhotoChip`, `acceptPhotoFile`, `clearPhoto` (Task 8) sono definite prima di essere collegate. `--page-ar` è dichiarata nel CSS e impostata nel JS con lo stesso nome (Task 7).
