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
// Veo accepts 4, 6 or 8 seconds, but not when the request also carries the
// last frame: there the only valid duration is 8. Every clip of the video is a
// transition between two frames, so 8 is the only possible choice.
function resolveVeoDuration(rawValue) {
  if (rawValue === undefined || rawValue === "") return LAST_FRAME_DURATION_SECONDS;
  const n = Number(rawValue);
  if (n === LAST_FRAME_DURATION_SECONDS) return n;
  console.warn(
    `⚠️  VEO_DURATION_SECONDS="${rawValue}" is not valid: with a first and last frame ` +
      `Veo only accepts ${LAST_FRAME_DURATION_SECONDS} seconds, using that.`,
  );
  return LAST_FRAME_DURATION_SECONDS;
}
const VEO_DURATION_SECONDS = resolveVeoDuration(process.env.VEO_DURATION_SECONDS);
const VEO_RESOLUTION = process.env.VEO_RESOLUTION || "720p";
const PORT = process.env.PORT || 3000;

if (!GEMINI_API_KEY) {
  console.error("\n⚠️  GEMINI_API_KEY is missing. Copy .env.example to .env and paste your key.\n");
}

const MEMORY_CAP_MB = Number(process.env.MEMORY_CAP_MB) || 512;
const MAX_PAGES_META = 5000;

// Images and clips live here and only here: a restart loses them, by design.
const assets = new MemoryStore({ capBytes: MEMORY_CAP_MB * 1024 * 1024 });

// validateChain() reads the metadata with the pagesMeta[id] syntax, so the
// object stays an object; the insertion order is kept apart so we can drop the
// oldest entries once the cap is passed.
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

// An asset that was still needed but left the store is not a generic error:
// the client has to be able to tell the user what happened.
class AssetGoneError extends Error {
  constructor(id) {
    super("A page of the chain has left the server's memory.");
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
  throw new Error("No image in Gemini's response.");
}

// --- Serialize generation requests (one at a time) ---
let generationTail = Promise.resolve();
function serialize(fn) {
  const run = generationTail.then(fn, fn);
  generationTail = run.catch(() => {});
  return run;
}

// --- Serialize videos separately from pages: Veo and Gemini have different
// quotas, and a clip taking minutes must not hold /api/page hostage ---
let videoTail = Promise.resolve();
function serializeVideo(fn) {
  const run = videoTail.then(fn, fn);
  videoTail = run.catch(() => {});
  return run;
}

// --- Video of the chain: one job per chain, one clip at a time ---
const tours = new Map();
// Clips with the same key (fromId/toId/model/duration) currently generating:
// two different tours sharing a transition must not pay for it twice.
const clipsInFlight = new Map();

async function generateClip(clip) {
  const id = clipId({
    fromId: clip.fromId,
    toId: clip.toId,
    model: VEO_MODEL,
    durationSeconds: VEO_DURATION_SECONDS,
    resolution: VEO_RESOLUTION,
  });

  // already generated in this session: no call, no cost
  if (assets.has(id)) {
    return assetUrl(id);
  }

  // already generating (maybe for another tour): hook onto the same promise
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
    // on success as well as on failure: a failed clip must be retryable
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
    return res.status(400).json({ error: "invalid identifier" });
  }
  const entry = assets.get(id);
  if (!entry) {
    if (assets.wasEvicted(id)) {
      return res.status(410).json({ error: "asset no longer in memory" });
    }
    return res.status(404).json({ error: "asset not found" });
  }
  res.setHeader("Content-Type", entry.contentType);
  // ids are content-addressed: for a given id the content never changes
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
        return res.status(400).json({ error: "query must be 1-300 characters" });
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
          // no call to Gemini: the normalised photo already is page 1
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
        return res.status(400).json({ error: "invalid parentId" });
      }
      const { x, y } = parentClick;
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
        return res.status(400).json({ error: "coordinates out of range" });
      }
      const parentEntry = assets.get(parentId);
      if (!parentEntry) {
        const gone = assets.wasEvicted(parentId);
        return res.status(gone ? 410 : 404).json({
          error: gone
            ? "The starting page has left the memory: start again from a new topic."
            : "parent page not found",
        });
      }

      // the style is inherited from the parent: never taken from the client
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

    return res.status(400).json({ error: "invalid request body" });
  } catch (err) {
    if (err instanceof AssetGoneError) {
      return res.status(410).json({ error: err.message });
    }
    if (err instanceof PhotoError) {
      return res.status(400).json({ error: err.message });
    }
    console.error(err);
    return res.status(500).json({ error: err.message || "generation error" });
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

    // a running job is left alone; one that ended badly is rearmed and restarted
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
    return res.status(500).json({ error: err.message || "video error" });
  }
});

app.get("/api/tour/:tourId", (req, res) => {
  const id = req.params.tourId;
  if (!isPageId(id)) {
    return res.status(400).json({ error: "invalid tourId" });
  }
  const job = tours.get(id);
  if (!job) {
    return res.status(404).json({ error: "tour not found" });
  }
  return res.json(publicJob(job));
});

if (fssync.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  // any non-API route returns the index: the app is a SPA
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/")) return next();
    return res.sendFile(path.join(DIST_DIR, "index.html"));
  });
} else {
  console.warn("\n⚠️  dist/ is missing. Run `npm run build` (or `npm run dev` for development).\n");
}

app.listen(PORT, () => {
  console.log(`\n📖 Infinite Book listening on http://localhost:${PORT}\n`);
});
