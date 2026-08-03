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
import {
  LAST_FRAME_DURATION_SECONDS,
  costPerSecond,
  downloadVideo,
  extractVideoUri,
  pollOperation,
  startVideo,
} from "./lib/veo.js";
import { MemoryStore } from "./lib/store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, "dist");

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image-preview";
const VEO_MODEL = process.env.VEO_MODEL || "veo-3.1-lite-generate-preview";
// Veo accetta 4, 6 o 8 secondi, ma non quando la richiesta porta anche il
// fotogramma finale: lì l'unica durata valida è 8. Ogni clip del flipbook è
// una transizione fra due fotogrammi, quindi 8 è l'unica scelta possibile.
function resolveVeoDuration(rawValue) {
  if (rawValue === undefined || rawValue === "") return LAST_FRAME_DURATION_SECONDS;
  const n = Number(rawValue);
  if (n === LAST_FRAME_DURATION_SECONDS) return n;
  console.warn(
    `⚠️  VEO_DURATION_SECONDS="${rawValue}" non valida: con primo e ultimo fotogramma ` +
      `Veo accetta solo ${LAST_FRAME_DURATION_SECONDS} secondi, uso quella.`,
  );
  return LAST_FRAME_DURATION_SECONDS;
}
const VEO_DURATION_SECONDS = resolveVeoDuration(process.env.VEO_DURATION_SECONDS);
const VEO_RESOLUTION = process.env.VEO_RESOLUTION || "720p";
const PORT = process.env.PORT || 3000;

if (!GEMINI_API_KEY) {
  console.error("\n⚠️  Manca GEMINI_API_KEY. Copia .env.example in .env e inserisci la tua chiave.\n");
}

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

// --- Composite a red ring + dot marker onto a PNG using an SVG overlay (no native deps) ---
async function compositeMarker(imageBuffer, x, y) {
  // Use sharp for raster compositing with an SVG overlay.
  const sharp = (await import("sharp")).default;
  const meta = await sharp(imageBuffer).metadata();
  const w = meta.width;
  const h = meta.height;
  const cx = x * w;
  const cy = y * h;
  const r = Math.max(w, h) * 0.04;
  const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="red" stroke-opacity="0.6" stroke-width="${r * 0.35}"/>
    <circle cx="${cx}" cy="${cy}" r="${r * 0.35}" fill="red" fill-opacity="0.95"/>
  </svg>`;
  return sharp(imageBuffer)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png()
    .toBuffer();
}

// --- Gemini (Nano Banana) call ---
async function callGeminiImage({ promptText, referenceImageBase64 }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

  const parts = [{ text: promptText }];
  if (referenceImageBase64) {
    parts.push({
      inline_data: { mime_type: "image/png", data: referenceImageBase64 },
    });
  }

  const body = {
    contents: [{ parts }],
    generationConfig: {
      responseModalities: ["IMAGE"],
      imageConfig: { aspectRatio: "16:9" },
    },
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);

  let resp;
  try {
    resp = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": GEMINI_API_KEY,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }

  if (!resp.ok) {
    const text = await resp.text().catch(() => "");
    throw new Error(`Gemini API error ${resp.status}: ${text.slice(0, 500)}`);
  }

  const data = await resp.json();
  const candidateParts = data?.candidates?.[0]?.content?.parts || [];
  for (const part of candidateParts) {
    const inline = part.inlineData || part.inline_data;
    if (inline?.data) return Buffer.from(inline.data, "base64");
  }
  throw new Error("Nessuna immagine nella risposta di Gemini.");
}

// --- Serialize generation requests (one at a time) ---
let generationTail = Promise.resolve();
function serialize(fn) {
  const run = generationTail.then(fn, fn);
  generationTail = run.catch(() => {});
  return run;
}

// --- Serializza i video separatamente dalle pagine: Veo e Gemini hanno quote
// diverse, e una clip che ci mette minuti non deve tenere in ostaggio /api/page ---
let videoTail = Promise.resolve();
function serializeVideo(fn) {
  const run = videoTail.then(fn, fn);
  videoTail = run.catch(() => {});
  return run;
}

// --- Video del percorso: un job per catena, una clip alla volta ---
const tours = new Map();
// Clip con la stessa chiave (fromId/toId/model/durata) in corso di generazione:
// due tour diversi che condividono una transizione non devono pagarla due volte.
const clipsInFlight = new Map();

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

// --- Express app ---
const app = express();
app.use(express.json({ limit: "12mb" }));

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

app.post("/api/page", async (req, res) => {
  try {
    const { query, photo, photoAsIs, parentId, parentClick } = req.body || {};

    // --- First page ---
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
    }

    // --- Child page ---
    if (typeof parentId === "string" && parentClick && typeof parentClick.x === "number" && typeof parentClick.y === "number") {
      if (!isPageId(parentId)) {
        return res.status(400).json({ error: "parentId non valido" });
      }
      const { x, y } = parentClick;
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
        return res.status(400).json({ error: "coordinate fuori range" });
      }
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
    }

    return res.status(400).json({ error: "corpo della richiesta non valido" });
  } catch (err) {
    if (err instanceof AssetGoneError) {
      return res.status(410).json({ error: err.message });
    }
    if (err instanceof PhotoError) {
      return res.status(400).json({ error: err.message });
    }
    console.error(err);
    return res.status(500).json({ error: err.message || "errore di generazione" });
  }
});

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
      resolution: VEO_RESOLUTION,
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
  if (!isPageId(id)) {
    return res.status(400).json({ error: "tourId non valido" });
  }
  const job = tours.get(id);
  if (!job) {
    return res.status(404).json({ error: "tour non trovato" });
  }
  return res.json(publicJob(job));
});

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

app.listen(PORT, () => {
  console.log(`\n📖 Flipbook clone in ascolto su http://localhost:${PORT}\n`);
});
