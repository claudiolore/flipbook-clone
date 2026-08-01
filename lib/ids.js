import crypto from "node:crypto";

export const VERSION = "v3";

// Formato canonico di un id di pagina: 24 caratteri esadecimali (vedi hash()).
const PAGE_ID_RE = /^[a-f0-9]{24}$/;

export function isPageId(value) {
  return typeof value === "string" && PAGE_ID_RE.test(value);
}

export function normalize(q) {
  return (q || "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function hash(str) {
  return crypto.createHash("sha256").update(str).digest("hex").slice(0, 24);
}

export function photoHash(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 24);
}

export function firstPageId({ mode, photo = "", query = "" }) {
  return hash(`first${VERSION}${mode}|${photo}|${normalize(query)}`);
}

export function childPageId(parentId, x, y) {
  return hash(`child${VERSION}${parentId}${x.toFixed(2)}${y.toFixed(2)}`);
}
