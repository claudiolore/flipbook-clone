import sharp from "sharp";

// Il beige della carta: è la variabile --paper di public/style.css.
export const PAPER = { r: 0xf3, g: 0xea, b: 0xd9, alpha: 1 };

const TARGET_AR = 16 / 9;

// Veo accetta solo 16:9 o 9:16, ma una pagina "foto così com'è" può avere
// qualsiasi proporzione: la incorniciamo su fondo carta invece di tagliarla.
export async function padTo16x9(buffer) {
  let meta;
  try {
    meta = await sharp(buffer).metadata();
  } catch {
    throw new Error("Fotogramma non leggibile.");
  }
  const width = meta.width;
  const height = meta.height;
  if (!width || !height) {
    throw new Error("Fotogramma non leggibile.");
  }

  const ratio = width / height;
  if (Math.abs(ratio - TARGET_AR) < 0.005) {
    return sharp(buffer).png().toBuffer();
  }

  const targetWidth = ratio > TARGET_AR ? width : Math.round(height * TARGET_AR);
  const targetHeight = ratio > TARGET_AR ? Math.round(width / TARGET_AR) : height;
  const left = Math.floor((targetWidth - width) / 2);
  const top = Math.floor((targetHeight - height) / 2);

  return sharp(buffer)
    .extend({
      top,
      bottom: targetHeight - height - top,
      left,
      right: targetWidth - width - left,
      background: PAPER,
    })
    .png()
    .toBuffer();
}
