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
