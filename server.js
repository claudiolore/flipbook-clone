import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import fssync from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GENERATED_DIR = path.join(__dirname, "public", "generated");
const META_FILE = path.join(__dirname, "pages.json");
const VERSION = "v2";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image-preview";
const PORT = process.env.PORT || 3000;

if (!GEMINI_API_KEY) {
  console.error("\n⚠️  Manca GEMINI_API_KEY. Copia .env.example in .env e inserisci la tua chiave.\n");
}

await fs.mkdir(GENERATED_DIR, { recursive: true });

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

// --- Style description: single source of truth (beige/paper watercolor illustrated-book style) ---
const STYLE_DESCRIPTION = `Painting style (must remain consistent across every page):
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

function firstPagePrompt(query) {
  return `${STYLE_DESCRIPTION}

Subject: ${query}

Compose a single 16:9 illustrated explainer about the subject above,
drawn full-bleed across the whole frame as one flat panel.
Let the scene's content (objects, layout, metaphor) be whatever best
explains the subject — cross-section, exploded view, timeline, anatomy,
flow, comparison, or scene — chosen to fit this specific topic.

Output a single image, 16:9. Print the title clearly inside the image.`;
}

function childPagePrompt() {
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

// --- Content-addressed ids ---
function normalize(q) {
  return q.trim().replace(/\s+/g, " ").toLowerCase();
}
function hash(str) {
  return crypto.createHash("sha256").update(str).digest("hex").slice(0, 24);
}
function firstPageId(query) {
  return hash("first" + VERSION + normalize(query));
}
function childPageId(parentId, x, y) {
  return hash("child" + VERSION + parentId + x.toFixed(2) + y.toFixed(2));
}
function imagePathFor(id) {
  return path.join(GENERATED_DIR, `${id}.png`);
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
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.post("/api/page", async (req, res) => {
  try {
    const { query, parentId, parentClick } = req.body || {};

    // --- First page ---
    if (typeof query === "string") {
      const q = query.trim();
      if (q.length < 1 || q.length > 300) {
        return res.status(400).json({ error: "query deve avere 1-300 caratteri" });
      }
      const id = firstPageId(q);
      const imgPath = imagePathFor(id);

      if (!fssync.existsSync(imgPath) || fssync.statSync(imgPath).size === 0) {
        await serialize(async () => {
          const buf = await callGeminiImage({ promptText: firstPagePrompt(q) });
          await fs.writeFile(imgPath, buf);
        });
      }

      pagesMeta[id] = { parentId: null, parentClick: null, initialQuery: q };
      await saveMeta();

      return res.json({
        page: { id, imageUrl: `/generated/${id}.png`, parentId: null, parentClick: null, initialQuery: q },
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

      const id = childPageId(parentId, x, y);
      const imgPath = imagePathFor(id);

      if (!fssync.existsSync(imgPath) || fssync.statSync(imgPath).size === 0) {
        await serialize(async () => {
          const parentBuf = await fs.readFile(parentImgPath);
          const markedBuf = await compositeMarker(parentBuf, x, y);
          const buf = await callGeminiImage({
            promptText: childPagePrompt(),
            referenceImageBase64: markedBuf.toString("base64"),
          });
          await fs.writeFile(imgPath, buf);
        });
      }

      pagesMeta[id] = { parentId, parentClick: { x, y }, initialQuery: null };
      await saveMeta();

      return res.json({
        page: { id, imageUrl: `/generated/${id}.png`, parentId, parentClick: { x, y }, initialQuery: null },
      });
    }

    return res.status(400).json({ error: "corpo della richiesta non valido" });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message || "errore di generazione" });
  }
});

app.listen(PORT, () => {
  console.log(`\n📖 Flipbook clone in ascolto su http://localhost:${PORT}\n`);
});
