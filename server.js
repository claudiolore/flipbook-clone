import "dotenv/config";
import express from "express";
import fs from "node:fs/promises";
import fssync from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { firstPageId, childPageId, isPageId } from "./lib/ids.js";
import { MODES, resolveMode, styleForMode } from "./lib/modes.js";
import { firstPagePrompt, photoPagePrompt, promptForChild, transitionPrompt } from "./lib/prompts.js";
import { PhotoError, clearUploads, decodePhoto, normalizePhoto, savePhoto } from "./lib/photo.js";
import { padTo16x9 } from "./lib/frames.js";
import { armJob, clipId, createJob, publicJob, runJob, tourId, validateChain, TourError } from "./lib/tour.js";
import { costPerSecond, downloadVideo, extractVideoUri, pollOperation, startVideo } from "./lib/veo.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GENERATED_DIR = path.join(__dirname, "public", "generated");
const UPLOADS_DIR = path.join(__dirname, "public", "uploads");
const CLIPS_DIR = path.join(__dirname, "public", "clips");
const META_FILE = path.join(__dirname, "pages.json");

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image-preview";
const VEO_MODEL = process.env.VEO_MODEL || "veo-3.1-lite-generate-preview";
const VEO_ALLOWED_DURATIONS = [4, 6, 8];
function resolveVeoDuration(rawValue) {
  if (rawValue === undefined || rawValue === "") return 4;
  const n = Number(rawValue);
  if (VEO_ALLOWED_DURATIONS.includes(n)) return n;
  console.warn(
    `⚠️  VEO_DURATION_SECONDS="${rawValue}" non valida (deve essere 4, 6 o 8): uso 4 secondi.`,
  );
  return 4;
}
const VEO_DURATION_SECONDS = resolveVeoDuration(process.env.VEO_DURATION_SECONDS);
const VEO_RESOLUTION = process.env.VEO_RESOLUTION || "720p";
const PORT = process.env.PORT || 3000;

if (!GEMINI_API_KEY) {
  console.error("\n⚠️  Manca GEMINI_API_KEY. Copia .env.example in .env e inserisci la tua chiave.\n");
}

await fs.mkdir(GENERATED_DIR, { recursive: true });
await fs.mkdir(CLIPS_DIR, { recursive: true });

// Le foto caricate sono usa-e-getta: a ogni avvio si riparte da zero.
const removedUploads = await clearUploads(UPLOADS_DIR);
if (removedUploads > 0) {
  console.log(`🧹 Rimosse ${removedUploads} foto caricate da una sessione precedente.`);
}

// --- Tiny JSON "database" for page metadata (id -> {parentId, parentClick, initialQuery}) ---
let pagesMeta = {};
if (fssync.existsSync(META_FILE)) {
  try {
    pagesMeta = JSON.parse(await fs.readFile(META_FILE, "utf-8"));
  } catch {
    pagesMeta = {};
  }
}
async function saveMeta() {
  await fs.writeFile(META_FILE, JSON.stringify(pagesMeta, null, 2));
}

function imagePathFor(id) {
  return path.join(GENERATED_DIR, `${id}.png`);
}

async function pageDimensions(imgPath) {
  const sharp = (await import("sharp")).default;
  const meta = await sharp(imgPath).metadata();
  return { width: meta.width, height: meta.height };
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

function clipPathFor(id) {
  return path.join(CLIPS_DIR, `${id}.mp4`);
}

async function generateClip(clip) {
  const id = clipId({
    fromId: clip.fromId,
    toId: clip.toId,
    model: VEO_MODEL,
    durationSeconds: VEO_DURATION_SECONDS,
    resolution: VEO_RESOLUTION,
  });
  const file = clipPathFor(id);
  const partFile = `${file}.part`;
  const url = `/clips/${id}.mp4`;

  // già generata in passato: nessuna chiamata, nessun costo
  if (fssync.existsSync(file) && fssync.statSync(file).size > 0) {
    return url;
  }

  // già in generazione (magari per un altro tour): agganciati alla stessa promise
  const inFlight = clipsInFlight.get(id);
  if (inFlight) {
    return inFlight;
  }

  const promise = serializeVideo(async () => {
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

    // scrittura atomica: mai un .mp4 troncato scambiato per una clip valida
    try {
      await fs.writeFile(partFile, video);
      await fs.rename(partFile, file);
    } catch (err) {
      await fs.rm(partFile, { force: true }).catch(() => {});
      throw err;
    }
    return url;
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
app.use(express.static(path.join(__dirname, "public")));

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

    // --- Child page ---
    if (typeof parentId === "string" && parentClick && typeof parentClick.x === "number" && typeof parentClick.y === "number") {
      if (!isPageId(parentId)) {
        return res.status(400).json({ error: "parentId non valido" });
      }
      const { x, y } = parentClick;
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
        return res.status(400).json({ error: "coordinate fuori range" });
      }
      const parentImgPath = imagePathFor(parentId);
      if (!fssync.existsSync(parentImgPath)) {
        return res.status(404).json({ error: "pagina padre non trovata" });
      }

      // lo stile si eredita dal padre: mai preso dal client
      const parentMeta = pagesMeta[parentId] || {};
      const style = parentMeta.style === "photo" ? "photo" : "illustration";
      const sourcePhoto = parentMeta.sourcePhoto || null;

      const id = childPageId(parentId, x, y);
      const imgPath = imagePathFor(id);

      if (!fssync.existsSync(imgPath) || fssync.statSync(imgPath).size === 0) {
        await serialize(async () => {
          const parentBuf = await fs.readFile(parentImgPath);
          const markedBuf = await compositeMarker(parentBuf, x, y);
          const buf = await callGeminiImage({
            promptText: promptForChild(style),
            referenceImageBase64: markedBuf.toString("base64"),
          });
          await fs.writeFile(imgPath, buf);
        });
      }

      const { width, height } = await pageDimensions(imgPath);
      pagesMeta[id] = {
        parentId,
        parentClick: { x, y },
        initialQuery: null,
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
          parentId,
          parentClick: { x, y },
          initialQuery: null,
          style,
          sourcePhoto,
          width,
          height,
        },
      });
    }

    return res.status(400).json({ error: "corpo della richiesta non valido" });
  } catch (err) {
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

app.listen(PORT, () => {
  console.log(`\n📖 Flipbook clone in ascolto su http://localhost:${PORT}\n`);
});
