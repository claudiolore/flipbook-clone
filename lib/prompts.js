// --- Style description: single source of truth (beige/paper watercolor illustrated-book style) ---
export const STYLE_DESCRIPTION = `Painting style (must remain consistent across every page):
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

// --- Photographic counterpart, used when the chain started from a real photo ---
export const PHOTO_STYLE_DESCRIPTION = `Photographic style (must remain consistent across every page):
- Realistic photography, not illustration and not a 3D render
- Match the reference image: same lighting direction and quality, same colour
  temperature, same depth of field, same grain and sensor character
- Natural, plausible materials and surfaces

Strict exclusions:
- No illustration, no watercolour, no ink outlines, no painterly treatment
- No overlaid text, captions, titles, labels or watermarks
- No borders, frames, vignettes, mounts or drop shadows
- No collage, no split screens, no picture-in-picture`;

export function firstPagePrompt(query) {
  return `${STYLE_DESCRIPTION}

Subject: ${query}

Compose a single 16:9 illustrated explainer about the subject above,
drawn full-bleed across the whole frame as one flat panel.
Let the scene's content (objects, layout, metaphor) be whatever best
explains the subject — cross-section, exploded view, timeline, anatomy,
flow, comparison, or scene — chosen to fit this specific topic.

Output a single image, 16:9. Print the title clearly inside the image.`;
}

export function photoPagePrompt(query) {
  const guidance = query
    ? `

The reader asked: "${query}". Frame the photograph's subject through that
request — let it decide the title and what the illustration emphasises.`
    : "";

  return `${STYLE_DESCRIPTION}

The provided image is a photograph supplied by the reader.

Identify what the photograph shows and turn it into a single 16:9
illustrated explainer about that subject, drawn full-bleed across the
whole frame as one flat panel. Explain it visually — cross-section,
exploded view, anatomy, mechanism, or scene — whichever fits the subject.

Do not trace or reproduce the photograph pixel for pixel: reinterpret its
subject in the painting style described above.${guidance}

Output a single image, 16:9. Print the title clearly inside the image.`;
}

export function childPagePrompt() {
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

export function childPhotoPrompt() {
  return `${PHOTO_STYLE_DESCRIPTION}

You are continuing a photographic series.
The provided image is a photograph. A red circle marks the area the
reader pointed at.

Generate the next photograph: a plausible close-up or macro shot of
whatever the red circle is on, as if the viewer physically moved closer.
Recompose the framing to 16:9 around that point — the reference may have
a different aspect ratio, so extend or crop the surrounding scene as
needed while keeping it consistent with what the reference shows.

Critical: keep photographic continuity with the reference — the same
place, the same light, the same moment, just closer.

Do NOT include the red circle or any cursor mark in the output.

Output a single image, 16:9.`;
}

export function promptForChild(style) {
  return style === "photo" ? childPhotoPrompt() : childPagePrompt();
}

// --- Video: transizione animata fra due pagine (Veo 3.1) ---

// Entra negli id delle clip: cambiarla invalida la cache dei video su disco.
export const PROMPT_VERSION = "t1";

export function regionLabel(x, y) {
  const col = x < 1 / 3 ? "left" : x < 2 / 3 ? "centre" : "right";
  const row = y < 1 / 3 ? "upper" : y < 2 / 3 ? "middle" : "lower";
  if (row === "middle" && col === "centre") return "dead centre";
  return `${row} ${col}`;
}

export function transitionPrompt(style, click) {
  const look = style === "photo" ? PHOTO_STYLE_DESCRIPTION : STYLE_DESCRIPTION;
  const where = regionLabel(click.x, click.y);

  return `${look}

Animate one single continuous camera move between the two supplied frames.
The first frame is exactly where the shot starts; the last frame is exactly
where it must end. Push the camera slowly and steadily toward the ${where}
area of the first frame, so that detail grows until it fills the frame and
settles into the final image.

Hard requirements:
- One unbroken move: no cuts, no dissolves, no flashes, no shake, no rewind
- Nothing enters or leaves the scene: no new characters, objects, captions
  or titles beyond what the two frames already show
- Keep the palette, the line quality and the lighting of the supplied frames
- No red circle, no cursor, no pointer, no highlight of any kind
- Completely silent: no music, no speech, no sound effects, no ambience`;
}
