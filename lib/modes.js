export const MODES = {
  TEXT: "text",
  PHOTO_SUBJECT: "photo-subject",
  PHOTO_GUIDED: "photo-guided",
  PHOTO_AS_IS: "photo-as-is",
};

export function resolveMode({ hasPhoto, hasQuery, photoAsIs }) {
  if (!hasPhoto && !hasQuery) {
    throw new Error("Serve un testo o una foto per iniziare.");
  }
  if (!hasPhoto) return MODES.TEXT;
  if (photoAsIs) return MODES.PHOTO_AS_IS;
  return hasQuery ? MODES.PHOTO_GUIDED : MODES.PHOTO_SUBJECT;
}

export function styleForMode(mode) {
  return mode === MODES.PHOTO_AS_IS ? "photo" : "illustration";
}
