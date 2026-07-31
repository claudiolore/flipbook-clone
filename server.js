import "dotenv/config";
import express from "express";
import fs from "node:fs/promises";
import fssync from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { firstPageId, childPageId } from "./lib/ids.js";
import { MODES, resolveMode, styleForMode } from "./lib/modes.js";
import { firstPagePrompt, photoPagePrompt, promptForChild } from "./lib/prompts.js";
import { PhotoError, clearUploads, decodePhoto, normalizePhoto, savePhoto } from "./lib/photo.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GENERATED_DIR = path.join(__dirname, "public", "generated");
const UPLOADS_DIR = path.join(__dirname, "public", "uploads");
const META_FILE = path.join(__dirname, "pages.json");

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image-preview";
const PORT = process.env.PORT || 3000;

if (!GEMINI_API_KEY) {
  console.error("\n⚠️  Manca GEMINI_API_KEY. Copia .env.example in .env e inserisci la tua chiave.\n");
}

await fs.mkdir(GENERATED_DIR, { recursive: true });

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
      if (!/^[a-f0-9]{24}$/.test(parentId)) {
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

app.listen(PORT, () => {
  console.log(`\n📖 Flipbook clone in ascolto su http://localhost:${PORT}\n`);
});
