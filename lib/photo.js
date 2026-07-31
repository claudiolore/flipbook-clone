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

// Svuota il deposito delle foto caricate. Nessuno lo rilegge: la pagina in
// modalità "così com'è" viene copiata in public/generated/ e i figli leggono
// da lì, quindi ripulire non tocca la cache delle pagine.
export async function clearUploads(uploadsDir) {
  await fs.mkdir(uploadsDir, { recursive: true });
  const entries = await fs.readdir(uploadsDir, { withFileTypes: true });
  let removed = 0;
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(".png")) {
      await fs.rm(path.join(uploadsDir, entry.name), { force: true });
      removed += 1;
    }
  }
  return removed;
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
