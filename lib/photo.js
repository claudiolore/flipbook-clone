import sharp from "sharp";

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
    throw new PhotoError("Unsupported format: use PNG, JPEG or WebP.");
  }
  if (typeof dataBase64 !== "string" || dataBase64.length === 0) {
    throw new PhotoError("Photo missing.");
  }

  const buffer = Buffer.from(dataBase64, "base64");
  if (buffer.length === 0) {
    throw new PhotoError("Invalid photo.");
  }
  if (buffer.length > MAX_BYTES) {
    throw new PhotoError("Photo too large: the limit is 6 MB.");
  }

  let meta;
  try {
    meta = await sharp(buffer).metadata();
  } catch {
    throw new PhotoError("The file is not a readable image.");
  }
  if (!meta.width || !meta.height) {
    throw new PhotoError("The file is not a readable image.");
  }

  return { buffer, width: meta.width, height: meta.height };
}

export async function normalizePhoto(buffer) {
  const out = await sharp(buffer)
    .rotate() // apply the EXIF orientation: without it, phone photos arrive rotated
    .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer();

  const meta = await sharp(out).metadata();
  return { buffer: out, width: meta.width, height: meta.height };
}
