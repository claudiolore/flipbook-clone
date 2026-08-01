import { hash, isPageId } from "./ids.js";
import { PROMPT_VERSION } from "./prompts.js";

export const MAX_TOUR_PAGES = 20;

export class TourError extends Error {
  constructor(message) {
    super(message);
    this.name = "TourError";
  }
}

export function clipId({ fromId, toId, model, durationSeconds, resolution }) {
  return hash(`clip${PROMPT_VERSION}|${fromId}|${toId}|${model}|${durationSeconds}|${resolution}`);
}

export function tourId({ pageIds, model, durationSeconds, resolution }) {
  return hash(`tour${PROMPT_VERSION}|${pageIds.join(":")}|${model}|${durationSeconds}|${resolution}`);
}

// Il client manda solo degli id: la forma della catena la ricostruiamo da
// pagesMeta, mai da ciò che arriva dalla rete.
export function validateChain(pageIds, pagesMeta) {
  if (!Array.isArray(pageIds) || pageIds.length < 2) {
    throw new TourError("Servono almeno due pagine per fare un video.");
  }
  if (pageIds.length > MAX_TOUR_PAGES) {
    throw new TourError(`Massimo ${MAX_TOUR_PAGES} pagine per video.`);
  }

  for (const id of pageIds) {
    if (!isPageId(id)) {
      throw new TourError("Identificativo di pagina non valido.");
    }
    if (!pagesMeta[id]) {
      throw new TourError("Pagina non trovata.");
    }
  }

  const pairs = [];
  for (let i = 1; i < pageIds.length; i += 1) {
    const fromId = pageIds[i - 1];
    const toId = pageIds[i];
    const meta = pagesMeta[toId];
    if (meta.parentId !== fromId) {
      throw new TourError("Le pagine selezionate non formano una catena continua.");
    }
    const click = meta.parentClick;
    if (!click || !Number.isFinite(click.x) || !Number.isFinite(click.y)) {
      throw new TourError("Mancano le coordinate del click di una pagina.");
    }
    pairs.push({
      fromId,
      toId,
      click: { x: click.x, y: click.y },
      style: meta.style === "photo" ? "photo" : "illustration",
    });
  }
  return pairs;
}

// --- Job: una clip alla volta, in ordine, con lo stato leggibile dal client ---

export function createJob({ id, pairs }) {
  return {
    id,
    status: "pending",
    clips: pairs.map((pair, index) => ({
      index,
      fromId: pair.fromId,
      toId: pair.toId,
      click: pair.click,
      style: pair.style,
      status: "pending",
      url: null,
      error: null,
    })),
  };
}

export function publicJob(job) {
  return {
    tourId: job.id,
    status: job.status,
    clips: job.clips.map(({ index, status, url, error }) => ({ index, status, url, error })),
  };
}

// Dopo un errore si può riprovare: le clip già pronte restano, le altre
// tornano in attesa. Quelle su disco verranno comunque saltate dalla cache.
export function armJob(job) {
  job.status = "pending";
  for (const clip of job.clips) {
    if (clip.status !== "ready") {
      clip.status = "pending";
      clip.error = null;
      clip.url = null;
    }
  }
  return job;
}

export async function runJob(job, generateClip) {
  job.status = "running";
  for (const clip of job.clips) {
    if (clip.status === "ready") continue;
    clip.status = "running";
    try {
      clip.url = await generateClip(clip);
      clip.status = "ready";
    } catch (err) {
      clip.status = "error";
      clip.error = err.message || "errore sconosciuto";
      job.status = "error";
      return job;
    }
  }
  job.status = "done";
  return job;
}
