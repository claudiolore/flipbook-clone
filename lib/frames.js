import sharp from "sharp";

// Il beige della carta: è la variabile --paper di public/style.css.
export const PAPER = { r: 0xf3, g: 0xea, b: 0xd9, alpha: 1 };

const TARGET_AR = 16 / 9;
// Le pagine reali generate da Gemini escono a 1376×768 (rapporto 1.7917),
// lo 0.78% fuori da 16:9: con una tolleranza più stretta finiscono sempre
// nel ramo "da incorniciare" per un bordo beige di pochi pixel, invisibile
// ma che costringe comunque a un intero re-encode.
const AR_TOLERANCE = 0.02;
// Veo produce al massimo 720p: non ha senso mandargli fotogrammi più grandi.
const MAX_WIDTH = 1280;
const MAX_HEIGHT = 720;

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
  let framedBuffer;
  let framedWidth;
  let framedHeight;

  if (Math.abs(ratio - TARGET_AR) < AR_TOLERANCE) {
    framedBuffer = await sharp(buffer).png().toBuffer();
    framedWidth = width;
    framedHeight = height;
  } else {
    const targetWidth = ratio > TARGET_AR ? width : Math.round(height * TARGET_AR);
    const targetHeight = ratio > TARGET_AR ? Math.round(width / TARGET_AR) : height;
    const left = Math.floor((targetWidth - width) / 2);
    const top = Math.floor((targetHeight - height) / 2);

    framedBuffer = await sharp(buffer)
      .extend({
        top,
        bottom: targetHeight - height - top,
        left,
        right: targetWidth - width - left,
        background: PAPER,
      })
      .png()
      .toBuffer();
    framedWidth = targetWidth;
    framedHeight = targetHeight;
  }

  // Cap alla dimensione, mai ingrandimento: "contain" scala mantenendo le
  // proporzioni e riempie l'eventuale resto con lo stesso beige della carta.
  // Nota: il ridimensionamento parte da un buffer già "materializzato" (non
  // incatenato sulla stessa pipeline di extend()), perché sharp applica le
  // operazioni in un ordine interno fisso — resize prima di extend — a
  // prescindere dall'ordine in cui i metodi vengono chiamati sulla stessa
  // istanza, il che darebbe dimensioni sbagliate se le componessimo assieme.
  if (framedWidth > MAX_WIDTH || framedHeight > MAX_HEIGHT) {
    return sharp(framedBuffer)
      .resize({ width: MAX_WIDTH, height: MAX_HEIGHT, fit: "contain", background: PAPER })
      .png()
      .toBuffer();
  }

  return framedBuffer;
}
