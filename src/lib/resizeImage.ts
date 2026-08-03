import type { PhotoDraft } from "../types";

export const MAX_EDGE = 1600;
export const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export class PhotoInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PhotoInputError";
  }
}

// Resize the photo in the browser: avoids shipping 12 MB when 300 KB will do.
export async function fileToPhotoDraft(file: File): Promise<PhotoDraft> {
  if (!(ALLOWED_TYPES as readonly string[]).includes(file.type)) {
    throw new PhotoInputError("Unsupported format: use PNG, JPEG or WebP.");
  }

  // imageOrientation "from-image" applies the EXIF orientation of phone photos
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new PhotoInputError("The browser does not expose a 2D context.");
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
  return {
    dataBase64: dataUrl.split(",")[1],
    mimeType: "image/jpeg",
    // an image pasted from the clipboard has no file name
    name: file.name || "pasted image",
    previewUrl: dataUrl,
  };
}
